<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/hero-en-compact.svg">
    <img src="docs/assets/hero-en.svg" alt="dsh-sidenote: Follow the tangent. Keep the thread. Annotations, side chats, and answers to bring back." width="100%">
  </picture>
</p>

<p align="center">
  Side chats and selection annotations for <b>DeepSeek Harness</b>.<br>
  Explore a question beside your conversation. Bring the answer back to the task at hand.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#see-it-in-action">Demo</a> ·
  <a href="docs/usage_EN.md">User guide</a> ·
  <a href="README.md">中文</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-sidenote"><img src="https://img.shields.io/npm/v/dsh-sidenote?color=3B5BFD&amp;label=npm" alt="npm version"></a>
  <a href="https://github.com/g-yixuan/dsh-sidenote/actions/workflows/ci.yml"><img src="https://github.com/g-yixuan/dsh-sidenote/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-60708E" alt="MIT license"></a>
</p>

![Selected text offers Add to conversation or Ask in side chat, alongside a side-chat answer, pending annotation and handback chips, and context bubbles in sent messages](docs/assets/workflow-en.jpg)

<p align="center"><sub>dsh-sidenote 0.7.6 · DSH 0.2.1-rc.2 · DeepSeek V4.1 Flash · Recorded live</sub></p>

## Install

With DSH already installed, run:

```bash
dsh plugin --profile web add dsh-sidenote
```

Open DSH Web and click **Side** in the session header, or select a passage in a reply. You can also open a side chat with `/side` and switch focus between main and side inputs with `Alt+S`.

The main branch maintains **DSH 0.2.2 (from rc.1)** using the native conversation interface. Version 0.2.2-rc.1 is verified, and later RCs and the unsuffixed release in that series may be installed, with verification recorded against exact versions. DSH 0.2.2 requires Node.js 24.9 or newer. This range applies from plugin 0.8.3. Version 0.8.2 supports the 0.2.1 series. DSH 0.2.1 users pin `dsh-sidenote@0.8.2`, 0.2.0-rc.2 pins `dsh-sidenote@0.7.6`, and earlier hosts retain their last compatible package. See the [compatibility policy](docs/compatibility_EN.md).

## One task. Room to explore.

### Follow a question on the side

Clarify a detail during a design review or explore an implementation while reading code. Open a side chat from the current conversation. **The fork preserves the full history**, so you can pick up without explaining the context again.

### Put your feedback on the passage

Select part of a reply in the main conversation or a side chat, then add a question or comment. **The original passage and your note stay together.** Collect several notes, preview or remove them before sending, and keep writing in the composer.

For example, select the suggestion to show “No notes found” and ask for ready-to-use empty-state copy.

### Bring useful answers back

Click the **Bring back to main conversation** icon on the right of a side reply’s action row to bring back both **the question and its answer**. They appear above the main composer and travel with your next message. You can also send back the whole conversation or save a side chat as a regular session.

In the current source build, single and full reflows include each question’s selected text, notes and document excerpts, even when the message has no other text. The question omits the main conversation progress snapshot and earlier reflows.

Copy the session ID from the side-chat toolbar to reference that side chat with native `@` mentions in other conversations.

## See it in action

**Select a passage → explore it with context → bring the answer back.**

![Live Flash demo: select and annotate, preview and edit on hover, ask in a side chat, return the answer, and inspect context in the sent message](docs/assets/demo-en.gif)

[Watch the full-resolution MP4](docs/assets/demo-en.mp4) · [View the still screenshot](docs/assets/workflow-en.jpg)

<sub>Recorded on 2026-10-29 with dsh-sidenote 0.7.6 / DSH 0.2.1-rc.2. This English-language note-search design example uses real responses from the official DeepSeek V4.1 Flash API. The approximately 38-second recording shows the real interactions and complete model responses. <a href="docs/assets/README.md">About the media</a></sub>

## Details that keep work moving

| What matters | How Sidenote handles it |
|---|---|
| Explore several questions | Keep independent side-chat tabs in the right sidebar, switch freely, and reopen closed conversations. |
| Earlier context | Side chats inherit the full history, collapsed until you need it. |
| Side-chat input costs | A plain first question inherits the latest original mainline history where possible, preserving reusable cache prefixes; later questions keep that frozen context. |
| A familiar chat experience | The composer and messages match the native experience, with images, tool cards, and in-panel approvals. |
| Several pieces of feedback | Send annotations together, or preview and remove them individually. |
| A failed send | Annotations and draft text stay available for retry. |
| Picking up after a reload | Side-chat messages and the inherited-context section persist. If the sidebar is not restored, reopen through `/side`. |
| Keeping the session list focused | Side chats stay out of the list and search until saved as regular sessions. |
| A conversation worth keeping | Save it as a regular session and continue later. |

Before the first send, newly recorded mainline messages are inherited in their native form, with unfinished output added as a progress snapshot. Drafts with attachments, native references, annotations or handbacks, and side chats with their own commands or content, keep their original session and snapshot path to preserve content and settings. Actual cache hits depend on the model service; new questions, uncached output, model changes and compaction can still cause misses.

If the mainline changes its access permissions or approval policy after a side chat opens, the side chat keeps its original session and permissions and uses the progress snapshot. Changes to the side chat's own model, permissions or content during send preparation preserve the draft and prompt a retry.

If the side chat closes during first-send preparation or the session handoff cannot be saved, submission stops and the original draft is retained. Closing the panel does not retract a message already submitted. Failed candidates that were never handed over and have no independent work are archived where possible and released; history files and previously displayed side chats are kept. First-send preparation can add latency, and cache hits do not reduce context-window usage.

Select excerpts from official sidebar previews of Markdown, plain text/code, selectable-text PDFs, and Word/PowerPoint files. They accumulate as **Document quotes** in the main conversation and travel with the next message, retaining file sources and PDF page numbers without markers in the document. Browser pages and scanned documents are not supported yet.

With a side chat open, the document selection toolbar also shows its destination title. Choose it to add the excerpt to that side chat while keeping the current draft. Reselect the excerpt if the destination changes. Workspace files retain their relative paths. Absolute paths outside the workspace are reduced to the file name.

Document quotes, chat annotations, and side-chat reflows share one reference block in the same message, preserving full content and distinguishing file sources, the main conversation, and side discussions. PDF/Office page numbers refer to the official preview; older messages remain readable.

See the [user guide](docs/usage_EN.md) for controls, recovery behavior, and selection boundaries.

## Compatibility and help

The rolling window covers **the current RC/release series, with one optional admitted alpha series**, sharing native Conversation. Full validation admits an alpha series while maintenance continues for the current RC series. PRs test each series' minimum and latest verified hosts. Daily discovery tracks latest / next / alpha and new in-window hosts, with weekly regression across all in-window versions. When the current series rolls forward, retired hosts retain their last compatible plugin. See the [compatibility and maintenance policy](docs/compatibility_EN.md); published installations follow their Release declarations.

[Report a problem or suggest an improvement](https://github.com/g-yixuan/dsh-sidenote/issues/new/choose), including your DSH and plugin versions, reproduction steps, or a screenshot.

## Help shape Sidenote

Developers can [test the DSH 0.3.0-rc.1 candidate](docs/compatibility_EN.md#native-side-chat-candidate) in an isolated profile. The published support window is unchanged.

Feedback, reproductions, documentation, and code contributions are welcome in English or Chinese. See the [contributing guide](CONTRIBUTING_EN.md) for the development setup, commands, and required checks.

[Repository maintenance](docs/maintaining_EN.md) · [Release guide](docs/releasing_EN.md) · [MIT License](LICENSE)
