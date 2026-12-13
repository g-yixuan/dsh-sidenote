# Host compatibility and maintenance scope

[中文](compatibility.md) · English

The development branch maintains **the current RC/release series, with one optional alpha series admitted through validation**, sharing native Conversation. A series is the complete version without its prerelease suffix, such as `0.2.1`. The current series covers later RCs and the unsuffixed release from its minimum compatible RC. The alpha series covers later alphas from its minimum compatible alpha.

Installation eligibility and validation evidence are recorded separately. In `package.json`, `dshSupport` stores the current series' `minimum` and sorted `verified` inventory. The optional `alpha` entry stores the same fields for the additional alpha series. Ordinary PRs test each series' minimum and latest verified host, deduplicated. Periodic canaries cover intermediate and new versions. Future RCs and alphas may be installed before validation, with verification recorded against actual execution evidence.

| Series | Minimum compatible host | Verified exact versions | Required hosts on ordinary PRs |
|---|---|---|---|
| Current RC/release: 0.2.2 | 0.2.2-rc.1 | rc.1 | 0.2.2-rc.1 |

The table describes the full Web validation window. Ordinary PRs additionally require key journeys on the official macOS arm64 Desktop 0.2.2-rc.3 and rc.5, plus a dedicated status-service scenario on rc.3; scheduled canaries cover new in-window releases from the official stable/nightly feeds. See [maintenance](maintaining_EN.md). Desktop smoke does not establish full Web verification or verification of Windows, Linux or community builds.

The 0.2.2 range applies from plugin 0.8.3. Version 0.8.2 declares `>=0.2.1-rc.2 <0.2.2-0`, and published installations follow their Release and npm package. DSH 0.2.2 requires Node.js 24.9 or newer. Additional alpha series require validation before admission.

| Retired host | Installation to retain |
|---|---|
| DSH 0.2.1 (from rc.2) | Pin dsh-sidenote 0.8.2 |
| DSH 0.2.0-rc.2 | Pin dsh-sidenote 0.7.6 |
| DSH 0.1.7-rc.2 / 0.1.5-rc.2, no BS | Pin dsh-sidenote 0.6.5 |
| DSH 0.1.1-rc.2 + BS 0.12.3 / 0.18.0 | Pin dsh-sidenote 0.6.5 and the original BS version |
| DSH 0.1.2-rc.1 + BS 0.18.0 | Pin dsh-sidenote 0.6.5 and the original BS version |

0.6.5 includes @lilongsky's V4 reflow fix and subsequent failure acknowledgements, retaining the old interface and validated rc.3 compatibility. Native rc.3 support starts at 0.7.1; historical 0.7.0 does not support it. BS means dsh-better-sidebar; the current branch does not depend on it, and coexistence combinations are unverified.

Outside the window, the current branch carries no separate chat interface or per-PR historical-host matrix and does not backport features or routine fixes. Historical npm packages and Releases remain available. Critical patches are scoped separately; no long-lived branch per host is needed.

## Native side chat candidate

The development branch produces a private test package for DSH `0.3.0-rc.1` only. Use a Node.js version supported by that host (`^24.22.3 || >=26.13.1`). The regular `pnpm pack` and published support window stay unchanged. While active, Sidenote temporarily takes over the official side chat entry points. It loads the matching host controller for session identity, inheritance, indexing and archiving unused branches. Menus, annotations, context and reflows stay in Sidenote. There is no coexistence setting.

```bash
pnpm install --frozen-lockfile
pnpm pack:native
DSH_CMD="npx -y --package @deepseek-ai/dsh@0.3.0-rc.1 dsh" pnpm test:native
DSH_E2E_SIDECHAT_ORDER=last DSH_CMD="npx -y --package @deepseek-ai/dsh@0.3.0-rc.1 dsh" pnpm test:native
```

The package in `lib/native/` reuses the source version for local testing only. Never publish it. The test runs real installs, restarts, removal and reinstallation in a temporary profile. Leave the isolation directory at its default. The official bundle installs first by default and second with `last`. Set `DSH_E2E_BROWSER_CHANNEL=msedge` to use Edge.

During a standalone `/compact`, the candidate can branch immediately before the command when the loaded history rules out inherited task state. The official service still indexes the side conversation. If the history is partial or contains task state, creation waits for compaction to finish.

The source session indexes new side chats after use. Removing a recovery item hides it locally. Old browser records remain readable, but earlier regular forks cannot be indexed retroactively on another device. When Sidenote is removed, an official client that was previously enabled can reopen indexed conversations. It may show Sidenote XML in earlier messages. The default read-only instructions do not isolate the shared workspace. The controller and loader interfaces are experimental and require fresh validation on each new host version.

## Keeping an older host compatible

On DSH 0.2.1, pin its last compatible plugin:

```bash
dsh plugin --profile web add --save-exact dsh-sidenote@0.8.2
```

Earlier 0.1 hosts pin 0.6.5 as listed above. This writes an exact profile dependency so broad dependency updates cannot cross the compatibility boundary. After upgrading into the window, install a compatible newer plugin.

Three layers enforce this policy:

- **Repository:** `dshSupport` records series floors and verified versions. `node scripts/host-window.mjs` checks both DSH engines and the UI primitives peer against the series ranges and generates an exact CI matrix; `--all` emits all verified versions. The development range is `>=0.2.2-rc.1 <0.2.3-0`, bounding the current 0.2.2 RC/release series. DSH 0.2.0 checks DSH peers, so root engines alone is insufficient.
- **npm:** retain historical packages and point `latest` at the current plugin release. Dist-tags are aliases, not host-aware selection; old packages need neither removal nor a new name.
- **DSH installer/market:** enforce the declared range. The 0.2.1 market can select compatible releases from a complete index. Direct CLI installation rejects incompatible targets or restores the prior installation, without promising to search all historical npm versions. Automatic fallback on earlier installers is unverified.

Adding an alpha series and rolling the current series both require full functional, relevant real-model, and visible-browser journeys. Update the inventory, all three ranges, and bilingual guides through a PR, effective with the plugin release. Maintenance continues for the current RC series when an alpha series is added. On reaching RC/release, admit that series as the current series, remove its alpha window, and record the former series' last compatible plugin and exact installation command. Validate the next alpha series separately. Feature PRs retain the package version and releases use a separate PR.

## Native conversation reuse

Main and side share the host's Conversation, SessionProvider, composer, message flow, queue, commands, file references, attachments, model and reasoning controls, approvals and questions. The plugin adds forks, inherited-history folding, annotations, reflow, saving and recovery. Controlled annotation/reflow sends still use native arbitration and authoritative acceptance.

Side chats currently embed the native chat view. The main session page's Trajectory tab is not embedded in the sidebar, so sharing the chat interface does not imply parity with every main-page view entry.

Integration seams live in `src/client/host/`. Decorating the shared chat View and keyed message registry entries preserves the native renderer. History filtering, quote anchors, progress snapshots and workspace-list hiding rely on runtime slot seams covered by the fixed matrix, rather than a promised permanent hiding API. Unknown shapes retain the native interface without guessing message sources or recipients.

Multiple side chats use independent native tabs with retained visited bodies. Switching tabs does not close them; child identities, drafts, inheritance boundaries, and reflow sources remain separate. Reopening an already open child focuses it without forking again. Side chats stay hidden. Their browser/address-local identity outlives tabs and the searchable closed history, including manually removed recovery records; active native sessions are not archived. Saving produces a visible copy of completed history and is blocked while running, submitting, queued, or holding unsent text, attachments or annotations. Send or clear unsent content first so saving cannot close the source while leaving that content out of the copy. General settings offer no visibility toggle, and the former show preference is ignored. Deleted sessions are not restored and historical archives are not undone.

## Diagnostics

General settings offer no diagnostic toggle, and the former user preference is ignored. Developers can enable the header entry with a [temporary flag in the current tab](../CONTRIBUTING_EN.md#developer-diagnostics) to inspect or recheck available, waiting, unknown and unavailable capabilities. The flag survives reloads and expires when the tab closes. Diagnostic presentation does not control capability observation, failure retention or recovery, or change host developer settings.

Acceptance requires durable user/steering or authoritative Queue/Inbox data for the target session, never draft clearing or an optimistic bubble. Recheck is read-only and calls no model. Failed sends retain body, attachments and quotes for retry. Missing precise source messages hide badges without deleting quotes.

Reports download only on request and are never uploaded automatically. They contain software versions, capabilities, reasons and seams, excluding session IDs, prompts, authenticated URLs, cookies, keys and local paths. Inventories read running components; missing versions are not inferred from the CLI or devDependencies. Content search retains the host result limit without fetching extra results after filtering.

## Validation and rolling admission

Relevant PRs run `ci`, every `plugin-mount` for the minimum and latest verified hosts of both the current and alpha series, and the fixed `host-compatibility` summary. Failed, cancelled, or skipped dependencies cannot pass. Required checks remain ci + host-compatibility. Window changes keep these names; gate-structure changes require updating and reading back the actual ruleset.

Daily canary reads npm's versions and latest / next / alpha tags once. Using the same installation ranges, it deduplicates and runs full journeys for every published version awaiting verification, each series' newest published version, and in-window channel targets. This catches RCs and alphas whose tags advanced between probes. Every Monday, and when host-canary is enabled manually, it tests every published in-window version, including intermediate versions. Channels older than the current minimum remain in the report and follow the historical compatibility table. Other outside-window channels, including an alpha series reaching beta/RC, produce an admission failure while in-window hosts still run. Missing next or alpha tags may be skipped.

Each host uses official installation, isolated DSH_HOME, actual component versions, and the current bundle digest. Controlled models cover queue, stop, rejection, recovery, and main/side isolation; the separate official Flash lane validates external responses and real tools. Reports distinguish message acceptance from successful model replies. After full functional, relevant real-model, and visible-browser validation, record a new version in `verified` through a PR. Canary does not write verification records, publish plugins, or upgrade user environments, and is outside the required per-PR gate.

Future RCs and alphas within their admitted series may be installed before validation completes. If an interface actually breaks, adapt it or narrow the declared range through a PR identifying the affected versions. Evidence covers only versions actually exercised; minimum/latest checks do not replace intermediate-version admission and periodic regression. `pnpm test:compat` verifies that an incompatible update restores the current compatible build. At series retirement, separately verify that the old host rejects the new build and restores the exact historical dependency, package manifest, and client/server bytes; do not retain the old host in ordinary functional matrices. After `pnpm build && pnpm pack`, run this retirement check:

```bash
DSH_CMD="npx -y --package @deepseek-ai/dsh@0.2.1-rc.5 dsh" \
DSH_COMPAT_BASELINE=dsh-sidenote@0.8.2 \
DSH_COMPAT_REJECTED="file:$PWD/dsh-sidenote-$(node -p 'require("./package.json").version').tgz" \
pnpm test:compat
```
