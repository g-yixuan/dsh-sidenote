#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
VERSION="${DSH_DESKTOP_VERSION:-0.3.0-rc.1}"
SCENARIO="${DSH_DESKTOP_SCENARIO:-dedicated-status}"
[[ "$SCENARIO" = native || "$SCENARIO" = dedicated-status ]] || { echo 'Unknown Desktop scenario' >&2; exit 1; }
TARBALL="${TARBALL:-$ROOT/dsh-sidenote-$(node -p 'require("./package.json").version').tgz}"
[[ $(uname -s) = Darwin && $(uname -m) = arm64 ]] || { echo 'Desktop smoke requires macOS arm64' >&2; exit 1; }
[[ -f "$TARBALL" ]] || { echo 'Build and pack the plugin first' >&2; exit 1; }
TARBALL="$(cd "$(dirname "$TARBALL")" && pwd)/$(basename "$TARBALL")"
SCRATCH="$(mktemp -d /tmp/dsh-sidenote-desktop.XXXXXX)"
SCRATCH="$(cd "$SCRATCH" && pwd -P)"
RESULTS="$ROOT/test-results/desktop/$VERSION/$SCENARIO"
DSH_HOME="$SCRATCH/home"
OS_HOME="$SCRATCH/oshome"
WORKSPACE="$SCRATCH/workspace"
PROFILE="$DSH_HOME/profiles/desktop"
mkdir -p "$OS_HOME" "$DSH_HOME" "$WORKSPACE" "$RESULTS"
PORT="$(node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
CDP="http://127.0.0.1:$PORT"
MOUNT=""
close_desktop() {
  if curl -fsS "$CDP/json/version" >/dev/null 2>&1; then
    node --input-type=module - "$CDP" <<'JS' || true
import { chromium } from '@playwright/test'
import { setTimeout } from 'node:timers/promises'
const browser = await chromium.connectOverCDP(process.argv[2])
const session = await browser.newBrowserCDPSession()
await Promise.race([session.send('Browser.close').catch(() => {}), setTimeout(1000)])
await Promise.race([browser.close().catch(() => {}), setTimeout(1000)])
JS
  fi
  for ((attempt=0; attempt<100; attempt++)); do
    if ! pgrep -f -- "--user-data-dir=$SCRATCH/electron" >/dev/null; then return; fi
    sleep 0.2
  done
  echo "Desktop did not exit: $SCRATCH" >&2
  return 1
}
cleanup() {
  local code=$?
  close_desktop || code=1
  if [[ -n "$MOUNT" ]]; then hdiutil detach "$MOUNT" >/dev/null || code=1; fi
  for file in "$SCRATCH"/*.log; do
    if [[ -f "$file" ]]; then sed -E 's/(\?token=)[A-Za-z0-9_-]+/\1[redacted]/g' "$file" > "$RESULTS/$(basename "$file")"; fi
  done
  if [[ -f "$SCRATCH/desktop-inventory.json" ]]; then cp "$SCRATCH/desktop-inventory.json" "$RESULTS/"; fi
  if [[ $code = 0 && -z "${KEEP_HOME:-}" ]]; then rm -rf "$SCRATCH"; else echo "Desktop evidence home: $SCRATCH"; fi
  exit "$code"
}
trap cleanup EXIT

APP="${DSH_DESKTOP_APP:-}"
if [[ -z "$APP" ]]; then
  DMG="$SCRATCH/desktop.dmg"
  download="https://download.deepseek.com/dsh-desk/bin/mac-arm64"
  filename="deepseek-harness-$VERSION-mac-arm64.dmg"
  curl --fail --location --retry 3 --output "$DMG" "$download/$filename" || \
    curl --fail --location --retry 3 --output "$DMG" "$download/stable/$filename"
  MOUNT="$SCRATCH/mount"
  mkdir -p "$MOUNT"
  hdiutil attach "$DMG" -mountpoint "$MOUNT" -readonly -nobrowse >/dev/null
  APP="$SCRATCH/DeepSeek Harness.app"
  ditto "$MOUNT/DeepSeek Harness.app" "$APP"
  hdiutil detach "$MOUNT" >/dev/null
  MOUNT=""
fi
codesign --verify --deep --strict -R='anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM"' "$APP"
APP_VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
CLI="$APP/Contents/Resources/runtime/cli/bin/dsh"
[[ "$APP_VERSION" = "$VERSION" ]] || { echo "Expected $VERSION, got $APP_VERSION" >&2; exit 1; }
[[ "$(env HOME="$OS_HOME" DSH_HOME="$DSH_HOME" "$CLI" --version)" = "$VERSION" ]] || { echo 'Bundled CLI version mismatch' >&2; exit 1; }
printf '{"desktopVersion":"%s","cliVersion":"%s","platform":"macOS arm64","scenario":"%s"}\n' "$APP_VERSION" "$VERSION" "$SCENARIO" > "$RESULTS/desktop-host.json"

launch() {
  [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")" = "$VERSION" ]] || { echo 'Desktop version changed before launch' >&2; return 1; }
  open -g -j -n -a "$APP" --stdout "$SCRATCH/$1-stdout.log" --stderr "$SCRATCH/$1-stderr.log" \
    --env "HOME=$OS_HOME" --env "CFFIXED_USER_HOME=$OS_HOME" --env "ZDOTDIR=$OS_HOME" \
    --env "DSH_HOME=$DSH_HOME" --env DSH_TELEMETRY_DISABLED=1 \
    --args "--user-data-dir=$SCRATCH/electron" "--remote-debugging-port=$PORT" --remote-debugging-address=127.0.0.1
  for ((attempt=0; attempt<120; attempt++)); do
    if curl -fsS "$CDP/json/version" >/dev/null 2>&1 && [[ -f "$PROFILE/package.json" ]]; then return; fi
    sleep 1
  done
  echo 'Desktop failed to start or initialize its profile' >&2
  return 1
}

launch initialize
close_desktop
env HOME="$OS_HOME" ZDOTDIR="$OS_HOME" DSH_HOME="$DSH_HOME" DSH_TELEMETRY_DISABLED=1 "$CLI" plugin --profile desktop add "file:$TARBALL"
if [[ "$SCENARIO" = dedicated-status ]]; then
  cp -R tests/fixtures/desktop-status-service "$SCRATCH/status-fixture"
  env HOME="$OS_HOME" ZDOTDIR="$OS_HOME" DSH_HOME="$DSH_HOME" DSH_TELEMETRY_DISABLED=1 "$CLI" plugin --profile desktop add "file:$SCRATCH/status-fixture"
fi
cp tests/e2e/{controlled-model,runtime-inventory}.mjs "$SCRATCH/"
SEED="$(node scripts/seed-session.mjs "$DSH_HOME" "$WORKSPACE")"
node --input-type=module - "$SCRATCH" "$SEED" <<'JS'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [scratch, seed] = process.argv.slice(2)
const patch = join(scratch, 'home/profiles/desktop/cordis.patch.yml')
writeFileSync(patch, `- insert:\n  - id: sidenote-e2e-model\n    name: ${JSON.stringify(join(scratch, 'controlled-model.mjs'))}\n  - id: sidenote-e2e-inventory\n    name: ${JSON.stringify(join(scratch, 'runtime-inventory.mjs'))}\n    config:\n      output: ${JSON.stringify(join(scratch, 'desktop-inventory.json'))}\n- id: side-chat\n  name: dsh-sidenote\n  config:\n    finalRepliesDefaultAttempted: true\n- id: ui-chat\n  name: "@deepseek-ai/dsh-client-ui-chat"\n  config:\n    foldedReplies: final\n`)
// Electron's directory picker is outside the renderer. Seed the isolated workspace alongside the session log.
const storage = join(scratch, 'home/storages')
mkdirSync(storage, { recursive: true })
const id = randomUUID(), time = new Date().toISOString()
writeFileSync(join(storage, 'workspace.json'), JSON.stringify({ unit: { name: 'workspace', version: 2 },
  global: { initialized: true, workspaceIds: [id], archivedSessionIds: [], pinnedSessionIds: [] },
  tables: { workspaces: { [id]: { path: join(scratch, 'workspace'), title: 'workspace', sessionIds: [seed], createdAt: time, updatedAt: time } } } }))
JS
launch smoke
DSH_E2E_DESKTOP_CDP="$CDP" DSH_E2E_HOME="$DSH_HOME" DSH_E2E_SEED_SESSION="$SEED" \
DSH_E2E_DESKTOP_INVENTORY="$SCRATCH/desktop-inventory.json" DSH_E2E_DESKTOP_SCENARIO="$SCENARIO" PLAYWRIGHT_JSON_OUTPUT_FILE="$RESULTS/playwright-results.json" \
  pnpm exec playwright test desktop.e2e.ts --output "$RESULTS/playwright" --reporter list,json
