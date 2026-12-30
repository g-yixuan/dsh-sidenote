# Sidenote user guide

English · [中文](usage.md) · [Back to the overview](../README_EN.md)

## Open a side chat

A side chat forks the current main session with a full history snapshot, without compressing it into a summary. It is a real, independent DSH session that supports further conversation.

The first side question uses the latest available main history when possible. The two conversations then progress independently. Selected answers return with your next main message. History still counts toward the context window. Cache hits and charges depend on the provider. Click the usage counter below a reply to inspect that turn.

Use the session header's **Side** button, the right-sidebar entry, or `/side` in the main composer. Side chats reuse the main conversation’s native composer, message flow, tools, model and reasoning controls, permissions, commands, file references and attachments. Answer approvals and questions in the panel. Completion notifications require a successful turn; stopping or failing is not completion.

With an image-capable model, focus the side composer and press `⌘V` / `Ctrl+V` to paste clipboard images, or use the attachment button to select them. Images appear above the input and can be removed before sending. Send images on their own or together with text.

**Main conversation context** appears as soon as a side chat opens. The entire inherited section is collapsed by default. History and recent progress use the same chronological conversation layout: user bubbles, formatted answers, and expandable reasoning and tool calls. Expanding starts at the latest content; scroll up for earlier messages. Scrolling up pauses following, and **Back to latest** resumes it. Reply completion and delayed history loading respect your reading position. The composer stays at the bottom even in an empty chat. Fold state and native drafts survive reloads; `Alt+S` switches focus between the main composer and the current side composer, targeting only that side chat when multiple panes are visible.

Whether the main session is running or idle when the side chat opens, progress is previewed until the first send. That send freezes the context actually included and records its time; later main-session updates are not synchronized. Partial answers retain the text available at the cut, and pending tools retain their call records, marked **Unfinished at fork**. They never wait for or acquire later main-session results. Sending images with text follows the same rule. Images added to the main conversation after the side chat opens and before its first send are carried with the context too; image loading or submission failures preserve the draft for retry. Even during the first unfinished main turn, an empty side chat can show available context. Reasoning displays hide host signature metadata while preserving original history and the context actually inherited. The inherited section shares one compact scroll region; loading failures offer retry while preserving content and drafts.

When the main turn receives steering messages, the snapshot retains all progress after the inherited cut. New side-chat questions and answers stay outside the inherited history. The first pending bubble immediately shows the question and attachments without exposing the progress protocol.

If the main conversation continues for many turns and the page reloads before the first side send, the missing context is loaded before sending. Failed loading preserves the draft and references for retry.

After main-session compaction, **Main conversation context** starts with the latest committed summary, followed by the tail retained by the host and subsequent progress. Repeated compactions use only the latest summary; failed or uncommitted attempts do not hide content. Retained tail messages may predate the compaction event and are still included. Pruned tool outputs use the host’s retained result without reintroducing the original full text or dropping the surviving content. The original session history is not deleted. Pending main-session tasks stay on the main session; the new side chat does not execute copies of that queue.

![An independent conversation in the native sidebar](assets/sidechat-en.jpg)

The right sidebar can keep multiple side-chat tabs, each with independent history, drafts, and running state. Click a tab to switch. Create another through `/side` → **New side chat** or the sidebar **+** menu; the header **Side** button focuses the selected side chat. Search and reopen any retained closed side chat through `/side` without first closing other side chats. Closed entries are ordered newest first. The menu shows up to five options at a time. Scroll or search to find the rest. If scrolling hides the highlighted option, press Enter to bring it into view, then press Enter again to open it. Hover or focus a history row to reveal its remove button, then confirm in the same row. The original conversation stays in DSH and will no longer appear in `/side`. Only admitted native hosts are maintained; outside-window hosts pin plugin 0.6.5; see the [compatibility policy](compatibility_EN.md).

**Ask in side chat** targets the selected side-chat tab. When another sidebar page such as a file is selected, it uses the last opened side chat. The target is frozen when you click the action. Switching tabs afterward never redirects the quote. If the original target closes, the note remains available with a retry message.

### Session lists and recovery

Side chats stay out of the sidebar list and search results from creation, without briefly flashing into the list. Closing tabs or reloading does not put registered side chats back in the list. Saving as a regular session creates a visible copy.

Hidden side chats remain runnable. Reopen them from the recently closed entries in `/side`; use **Save as session** to keep a visible copy in the list. This does not recover deleted sessions or undo existing legacy archives. Historical 0.6.5 Releases retain their archive-based behavior; see the [compatibility policy](compatibility_EN.md).

## Select and annotate

On DSH 0.4.x, the Sidenote toolbar offers **Quote**, **Add to conversation**, and **Ask in side chat** in the main conversation. Quote inserts a native quote block into the source conversation's composer, where you can add your question. Add to conversation opens the annotation editor so you can write notes for individual passages and send them together. Main and side chats share the same toolbar, annotation editor, and previews.

When supported by the host, all three actions preserve Markdown using DSH’s native selection rules. Annotation previews and sent details show the Markdown source. A partial selection may include a whole link or formula, and a selection across table columns may include the header. Badges still point to the original selection. If Markdown is unavailable for any part, the entire selection falls back to plain text.

1. Select text in a completed assistant progress reply or final answer, including several reply bodies in the same turn.
2. Choose to add it to the main conversation or ask in a side chat, then write a note.
3. Click outside the editor or press `Enter` to save a new note; press `Esc` to cancel.
4. Annotation and side-chat reflow chips sit side by side above the composer. Hover to read complete quotes, notes, or returned questions and answers; move into the card to keep reading. Click a chip to keep it open, then press Escape or click outside to close. The compact card scrolls internally for long content. Hovering a chip gently reveals an × button that clears that category of annotations or reflows without affecting the other category or the message body. Edit notes in place: leaving the field saves, Escape cancels. Remove individual entries or clear the batch.

To write your question directly in the side chat, turn off **Add a note before asking in side chat** under **Settings → Sidenote**. **Ask in side chat** then skips the note editor and adds the passage as a pending annotation in the target side chat, ready to preview and send with your next message. A waiting status appears while the side chat becomes ready, and `Esc` cancels the handoff. A failed handoff opens the editor for retry.

![Select a passage, then add it to the conversation or ask in a side chat](assets/selection-en.jpg)

![Annotation and handback chips in one row, with a compact preview for reading the original text and editing the note](assets/context-preview-en.jpg)

Quotes and notes stay complete without being inserted into the body draft. Send a quote on its own, or together with text, images, and `@` references. Repeated selections accumulate annotations; numbered badges at the source help you find each passage. Badge numbers are round-local — the current batch counts 1..k contiguously, deletion compacts the rest, and sent numbers freeze.

Each message starts annotation numbering at 1, and model context uses the same numbers as the badges. Sent badges keep their numbers, turn gray, and remain clickable for review. New notes support multiple lines, with `Shift+Enter` for a line break and `Enter` to save.

The same selection rules apply to **All replies** and **Final answer only**, using only currently visible content. A selection containing reasoning, tool cards, process disclosure controls, or user messages is rejected in full; collapsed, hidden process content does not count as mixed content. Selections across sessions, main/side views, or turns are unsupported. A reply that is still streaming is temporarily ineligible; earlier completed progress replies need not wait for the whole turn to finish. Code, lists, and tables remain quotable, excluding code-copy controls.

**Selections in the main conversation** can go to the main conversation or a side chat. Main-to-side handoff waits for the chosen tab's actual child session. Press `Esc` to cancel the wait; a failed handoff keeps the note open for retry.

**Selections in a side chat** go only to that side chat, including selections in its inherited history. Partial text, paragraphs, lists, code, and multiple reply bodies in the same turn are supported.

Badges and highlights appear only in the conversation receiving the annotation: main-to-main and side-to-the-same-side selections show badges. Selecting main text to ask in a side chat leaves no badge in main and creates no source badge in the side chat. The full quote and note remain in the target side chat’s annotation chip and sent-message preview. Same-conversation badges stay within the visible source area; folded sources remain available through annotation previews.

After a reload, cross-reply quotes locate each original fragment separately, with badges and highlights clipped to their source view. If a display-setting change or folding hides part of the source, the badge and highlight temporarily disappear while the full quote remains available. They return when the original text is visible again, without attaching to similar text elsewhere.

### Quote documents from the official sidebar

Open a Markdown, plain-text, code, PDF, or Word/PowerPoint preview in the official sidebar, select body text, and click **Add to main conversation**. Complete excerpts accumulate under **Document quotes ×N** above the current main composer. There is no annotation editor or persistent marker/highlight in the document. Adding an excerpt keeps your reading position so you can continue collecting passages from the same or other files.

Hover or click the chip to read complete excerpts, filenames, and paths, remove individual items, or clear document quotes. Chat annotations, side-chat handbacks, and body text remain independent. PDF and converted Office previews show the selected page range using the preview's page order, starting at 1. Markdown never displays guessed source line numbers. Write questions in the main composer and send the excerpts with the next native message, or send excerpts on their own. Sent user bubbles retain the same document-quote preview.

Each excerpt is a snapshot of its text and source when added; later file edits do not change it. Closing a file or reloading preserves pending excerpts in their original main conversation. Opening the same file in another conversation does not import them. Failed sends retain the full batch, and excerpts added during submission stay pending for the next message. Source metadata and selected text travel to the model together; the plugin does not automatically read or attach the whole file.

Supported surfaces are the official Markdown, plain-text/code, and PDF previews with selectable text. Word/PowerPoint reuse the official converted PDF text layer and require a working host preview. Selections can span paragraphs or pages within one file; selections crossing files, tabs, or non-body controls are rejected. Browser pages, HTML, images, scanned PDFs, spreadsheet cells, terminals, and third-party renderers are not supported, and OCR is not provided. Complex or multi-column PDFs use the host text layer's selection order; review excerpts before sending.

### Sending and recovery

Submissions use the host's native input flow, retaining attachments, references, and queue / steer arbitration. Only a durable message or an authoritative queue occurrence in the target session marks the batch as sent and adds an annotation-count label to the message. An empty composer alone does not prove acceptance. With only annotations or pending reflows, use the same bottom-right Send button or press Enter, even with an empty body. There is no separate annotation-send button. During a reply, queue new messages and manage the visible native queue. Ctrl/Cmd+Enter steers; the next send wakes work preserved by Stop.

- Failed sends retain reflows, annotations, and body text. Notes added or edited during submission, and newly added reflows, stay active for the next message.
- Saved annotations are isolated by target session and survive reload. A storage warning explains memory-only operation when persistence is unavailable.
- When the host restores a native tab, it rebinds the original child. If the sidebar is not restored, use **Reopen** in `/side` to recover that child and its annotations.
- A new fork has its own independent annotation list.

Sent annotations and side-chat references stay inside their right-aligned user bubble, alongside the message body. The bubble remains even when no body text was sent. Hover a label to read the complete quote and note in a compact, read-only floating card without expanding the message bubble. Move into the card to keep reading, click to keep it open, and press Escape or click outside to close. The card opens above or below as space permits, and long content scrolls internally. Main and side conversations use the same presentation. While a task is running, pending bubbles and native queue rows show the same labels immediately, with hover and click previews. The host’s waiting state does not mean the model has read the content yet. Historical reflows injected by older versions remain compatible and are not resent on reload.

## Bring answers back to the main thread

Click the **Bring back to main conversation** icon at the far right of a side reply’s action row. Both the question and its answer appear above the main composer. The icon becomes a check without moving focus or sending immediately; removing the pending item enables adding it again. Preview or remove entries, then include them in your next main-thread message.

Reflows, quotes, annotations, body text, and attachments are submitted as one native message, sharing its queue or steer delivery window. Reflows are no longer injected separately ahead of the message. Pending context is cleared only after the host accepts the complete message; failures retain the batch for retry. Context-only reflows follow the same sending rules. Stopping with the queue preserved, deleting a queue item, or steering it affects its context together with the message.

**Reflow all** includes only completed final answers added after the fork, excluding inherited history, intermediate output, stopped and failed turns. Already-added answers do not duplicate; removing a pending entry enables adding it again. The main composer can also reference side chats with `@`. Use **Save as session** to create a visible copy of completed history. Saving is blocked while running, submitting, queued, or holding unsent text, attachments or annotations. Send or clear unsent content before saving.

When saving completes, the source side-chat tab closes and the saved copy opens. If you switched to another main conversation while saving, only the source tab closes; the current conversation stays open, and the saved copy is available in the session list.

To reference a side chat from another conversation, click the **Copy session ID** icon in its top toolbar. In the target composer, type `@`, paste the ID, select the native session reference candidate, then add your question and send. Copy is available once the host accepts the first message, including while a reply is running. After closing the side chat, you can still reference its saved context using the ID.

The saved session keeps the same layout: collapsible inherited context first, followed by its own side-chat messages. Reloads retain the original first-send cut instead of exposing raw protocol text or folding the side conversation into its inherited history. Opening another side chat from the saved session establishes a new inherited range. If the saved session is compacted again before another side chat is opened, the latest committed summary takes precedence over snapshots embedded in older messages. Recovery uses the marker position indexed by the host and does not automatically load all history for ordinary native forks.

![A side-chat finding ready to accompany the main-thread draft](assets/workflow-en.jpg)

## Sidenote settings

On first use after installation or an upgrade introducing this behavior, Sidenote makes one attempt per host profile to set **Replies After Collapse** in General settings to **Final answer only**, including an existing **All replies** choice. You can change it back afterward; reloads, restarts, and later upgrades do not override it again. Once the attempt has been recorded, a failed preference write is not retried automatically; change the option manually in General settings. The host preference remains after disabling or uninstalling Sidenote. It affects only collapsed work details; selections follow the visible-reply rules above.

Open DSH settings and select **Sidenote** in the left navigation. **Hide native quote** is on by default, hiding the Quote action in main and side-chat selection menus. Annotations and side-chat questions use their own actions. Turn the switch off when you want native quoting. Changes take effect immediately, are saved in the current host configuration, and survive reloads and restarts. An explicit user setting takes precedence over the default.

**Add a note before asking in side chat** is enabled by default. Turn it off to skip note entry for side-chat questions. This preference is also saved to the current host configuration and survives reloads and restarts. You can turn it back on at any time.

**Show the Side button in the header** is enabled by default. Turn it off to hide the header button. You can still open side chat from the right sidebar, `/side`, or a text selection. Changes take effect after saving and survive reloads and restarts. Existing configurations without this field default to enabled. For a handwritten host profile configuration, set `showHeaderButton: false` under `config` on the `id: side-chat` entry.

## Installation and troubleshooting

See the [overview](../README_EN.md#install) and [compatibility policy](compatibility_EN.md) for installation and verified versions. Supported native hosts need no BS. DSH 0.2.1 pins plugin 0.8.2; other outside-window hosts retain the last compatible package listed in the compatibility table. Engine ranges do not imply that every version inside them is verified.

[Report a problem](https://github.com/g-yixuan/dsh-sidenote/issues/new/choose) with your DSH and plugin versions, reproduction steps, or a screenshot. Normal use requires no diagnostic configuration; developer troubleshooting is documented in the [contributing guide](../CONTRIBUTING_EN.md#developer-diagnostics).

## Local development

```bash
dsh plugin --profile web add link:<repo path>
```

Client changes hot-reload; host changes require restarting `dsh web`. See the [contributing guide](../CONTRIBUTING_EN.md) for setup, architecture gates, typechecking, build and test order, and host validation.
