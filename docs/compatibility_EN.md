# Host compatibility and maintenance scope

[中文](compatibility.md) · English

DSH and our discovery checks include prereleases in the installation range `0.2.3-alpha.4 || >=0.3.0-0 <0.4.0-0`.

| Installable | Full Web validation | Basic checks |
|---|---|---|
| 0.3.x | 0.3.0-rc.1 | 0.3.0-alpha.1 |
| 0.2.3-alpha.4 (NEXT) | — | Controlled-model Web regression and macOS arm64 desktop test |

Basic checks cover installation, forking, reflow and recovery in another browser. The official macOS arm64 Desktop checks cover native flows and the dedicated status service on 0.3.0-rc.1.

The source build also targets the exact `0.2.3-alpha.4` core in DSH NEXT 2.0.26-next. The published 0.8.13 package does not include this change.

Use Node.js `^24.22.3 || >=26.13.1`. On macOS arm64 the bundled NEXT CLI installed the source build. The desktop test used a controlled model to check side chats, first-send handoff, message isolation and approvals. Other 0.2.3 builds and the Windows and Linux desktop apps have not been runtime-tested.

### Development checks for 0.4

The public installation range still excludes 0.4. The source build selects the official side chat controller using the host's fork capabilities. Side chats retain their native parent and hidden status. Saving as a regular session creates a separate copy. The host supplies global search results.

[The default 0.4.0-alpha.1 profile](https://github.com/deepseek-ai/DeepSeek-Harness/blob/dsh-v0.4.0-alpha.1/packages/bundle/base/cordis.patch.yml) disables body indexing. Search covers titles and workspace names by default, so a missing body match alone cannot establish whether a copy is visible. Check the regular list, session IDs returned by native search and body matches separately with the host configuration unchanged.

### Previous releases

| Retired host | Installation to retain |
|---|---|
| DSH 0.2.2 (from rc.1) | Pin dsh-sidenote 0.8.12 |
| DSH 0.2.1 (from rc.2) | Pin dsh-sidenote 0.8.2 |
| DSH 0.2.0-rc.2 | Pin dsh-sidenote 0.7.6 |
| DSH 0.1.7-rc.2 / 0.1.5-rc.2, no BS | Pin dsh-sidenote 0.6.5 |
| DSH 0.1.1-rc.2 + BS 0.12.3 / 0.18.0 | Pin dsh-sidenote 0.6.5 and the original BS version |
| DSH 0.1.2-rc.1 + BS 0.18.0 | Pin dsh-sidenote 0.6.5 and the original BS version |

0.6.5 includes @lilongsky's V4 reflow fix and subsequent failure acknowledgements, retaining the old interface and validated rc.3 compatibility. Native rc.3 support starts at 0.7.1; historical 0.7.0 does not support it. BS means dsh-better-sidebar; the current branch does not depend on it, and coexistence combinations are unverified.

Outside the window, the current branch carries no separate chat interface or per-PR historical-host matrix and does not backport features or routine fixes. Historical npm packages and Releases remain available. Critical patches are scoped separately; no long-lived branch per host is needed.

## Native side chat

Sidenote keeps its selection, side chat and reflow controls. It loads the official side chat service and takes over the matching UI while active. Disabling Sidenote restores any previously enabled official side chat UI and preserves the profile settings.

```bash
pnpm build && pnpm pack
DSH_EXPECTED_VERSION=0.3.0-rc.1 DSH_CMD="npx -y --package @deepseek-ai/dsh@0.3.0-rc.1 dsh" pnpm test:mount
DSH_E2E_SIDECHAT_ORDER=last DSH_EXPECTED_VERSION=0.3.0-rc.1 DSH_CMD="npx -y --package @deepseek-ai/dsh@0.3.0-rc.1 dsh" pnpm test:mount --smoke
```

Tests install, remove and reinstall via the CLI in an isolated profile. The official side chat installs first by default. Set `last` for the reverse order and `DSH_E2E_BROWSER_CHANNEL=msedge` for Edge.

During a standalone `/compact`, Sidenote can branch immediately before the command when the loaded history rules out inherited task state. The official service still indexes the side conversation. If the history is partial or contains task state, creation waits for compaction to finish.

The source session indexes new side chats after use. Removing a recovery item hides it locally. Old browser records remain readable, but earlier regular forks cannot be indexed retroactively on another device. When Sidenote is removed, an official client that was previously enabled can reopen indexed conversations. It may show Sidenote XML in earlier messages. The default read-only instructions do not isolate the shared workspace. The controller and loader interfaces are experimental and require fresh validation on each new host version.

## Keeping an older host compatible

On DSH 0.2.2 from rc.1, pin the last compatible plugin.

```bash
dsh plugin --profile web add --save-exact dsh-sidenote@0.8.12
```

Earlier 0.1 hosts pin 0.6.5 as listed above. This writes an exact profile dependency so broad dependency updates cannot cross the compatibility boundary. After upgrading into the window, install a compatible newer plugin.

Three layers enforce this policy:

- **Repository** uses `dshSupport.series` for the rolling installation range, `pinned` for individually checked versions and `verified` for exact versions with full evidence. `node scripts/host-window.mjs` checks both engines and the UI primitives peer and outputs the CI matrix.
- **npm:** retain historical packages and point `latest` at the current plugin release. Dist-tags are aliases, not host-aware selection; old packages need neither removal nor a new name.
- **DSH installer/market:** enforce the declared range. The 0.2.1 market can select compatible releases from a complete index. Direct CLI installation rejects incompatible targets or restores the prior installation, without promising to search all historical npm versions. Automatic fallback on earlier installers is unverified.

Changing the minor series requires a PR updating all three ranges, tests and both guides. Pin the last compatible plugin on older hosts.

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

Every PR runs `ci` and checks every pinned core and both ends of the verified list. See the [maintenance guide](maintaining_EN.md) for the `host-compatibility` gate.

Daily checks discover new hosts from npm versions and latest, next and alpha tags. Weekly checks cover all published versions in range. Unverified versions are installable. Resolve any incompatibility or narrow the range explicitly by PR.

Each host uses official installation, isolated DSH_HOME, actual component versions, and the current bundle digest. Controlled models cover queue, stop, rejection, recovery, and main/side isolation; the separate official Flash lane validates external responses and real tools. Reports distinguish message acceptance from successful model replies. After full functional, relevant real-model, and visible-browser validation, record a new version in `verified` through a PR. Canary does not write verification records, publish plugins, or upgrade user environments, and is outside the required per-PR gate.

Use `pnpm test:compat` to check rollback after an incompatible update. Run `pnpm build && pnpm pack` before checking the retired host.

```bash
DSH_CMD="npx -y --package @deepseek-ai/dsh@0.2.2-rc.5 dsh" \
DSH_COMPAT_BASELINE=dsh-sidenote@0.8.12 \
DSH_COMPAT_REJECTED="file:$PWD/dsh-sidenote-$(node -p 'require("./package.json").version').tgz" \
pnpm test:compat
```
