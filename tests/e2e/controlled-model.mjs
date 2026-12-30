/** Synthetic provider at the published LlmAdapter boundary. No input, Session,
 * transport, admission, queue, attachment or event projection is replaced. */
export const name = 'sidenote-e2e-model'
export const inject = ['llm']

// Keep a real turn pending until it is stopped, with an upper bound for failures.
function holdResponse(signal, duration = 40_000) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, duration)
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

// Match the human instruction separately from its inherited context, just as
// the real-model lane must do. Keep the full messages for history assertions.
function questionBody(text) {
  const end = text.indexOf('</mainline-progress-snapshot>')
  return text.startsWith('<mainline-progress-snapshot') && end >= 0 ? text.slice(end + '</mainline-progress-snapshot>'.length).trimStart() : text
}

export function apply(ctx) {
  const provider = 'sidenote-e2e'
  // Alpha hosts reserve 65,536 tokens of compaction headroom on model switches.
  const model = { provider, id: 'controlled', name: 'Controlled E2E', inputModalities: ['text', 'image'], context: { contextWindow: 262144 }, defaultMaxTokens: 128 }
  const adapter = {
    providerInfo: id => ({ id, name: 'Sidenote E2E' }),
    providerRetryPolicy: () => undefined,
    imageRequestPricing: () => undefined,
    listModels: async () => [model],
    resolveModel: async () => model,
    async prepareCall() { return { model, stream: options => this.stream(options) } },
    async *stream(options) {
      options.signal?.throwIfAborted()
      if (options.messages.at(-1)?.source === undefined && options.messages.some(message => message.content.some(block => block.type === 'text' && block.text.includes('[e2e:slow-compact]')))) await holdResponse(options.signal, 15_000)
      // Context producers also use role=user; only source=user is human input.
      const users = options.messages.filter(message => message.role === 'user' && message.source?.kind === 'user')
      const last = users.at(-1)?.content ?? []
      const text = questionBody(last.filter(block => block.type === 'text').map(block => block.text).join('\n'))
      // An image-only request can have no textual progress before its first token.
      if (text.trim() === '' && last.some(block => block.type === 'image')) await holdResponse(options.signal)
      const lastHuman = options.messages.findLastIndex(message => message.role === 'user' && message.source?.kind === 'user')
      const hasToolResult = options.messages.slice(lastHuman + 1).some(message => message.source?.kind === 'tool')
      let call
      if (!hasToolResult && text.includes('[e2e:side-todo]')) call = { name: 'todo_write', arguments: { todos: [{ content: 'Keep this task on the main thread', status: 'pending' }] } }
      if (!hasToolResult && text.includes('[e2e:question]')) call = { name: 'ask_user_question', arguments: { questions: [{ id: 'layout', question: 'Which native layout should we use?', options: [{ label: 'Compact', description: 'Keep the narrow sidebar' }, { label: 'Spacious', description: 'Use more space' }] }] } }
      if (!hasToolResult && text.includes('[e2e:approval]')) {
        const windows = process.platform === 'win32'
        const command = windows
          ? 'Set-Content -LiteralPath ../approval-target.txt -NoNewline -Encoding ascii -Value "approved native side tool`n"'
          : "printf 'approved native side tool\\n' > ../approval-target.txt"
        call = { name: windows ? 'pwsh' : 'bash', arguments: {
          description: 'Write isolated E2E marker', command, sandbox_permissions: 'danger-full-access',
          justification: 'Create only the isolated E2E marker after explicit approval.',
        } }
      }
      if (!hasToolResult && text.includes('[e2e:long-tool]')) call = { name: 'read', arguments: { file_path: 'long-tool.txt' } }
      if (!hasToolResult && text.includes('[e2e:body-selection]')) call = { name: 'read', arguments: { file_path: 'body-selection.txt' } }
      if (call) {
        const index = text.includes('[e2e:body-selection]') ? 1 : 0
        if (index) {
          const progress = 'PRE-CONTROLLED'
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: progress }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: progress } }
        }
        const block = { type: 'tool-call', id: 'sidenote-e2e-' + lastHuman, name: call.name, arguments: JSON.stringify(call.arguments) }
        yield { type: 'block-start', index, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      const textIndex = text.includes('[e2e:signed-thinking]') ? 1 : 0
      if (textIndex) {
        const thinking = '<signature>SIDENOTE_SIGNATURE_METADATA</signature>\n\nVisible reasoning from the host.'
        yield { type: 'block-start', index: 0, blockType: 'reasoning' }
        yield { type: 'reasoning-delta', index: 0, text: thinking }
        yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: thinking } }
      }
      let reply = 'Controlled E2E reply. This complete assistant response supports quote selection.\n\nSecond paragraph preserves the full selected text.'
      if (text === '[e2e:markdown-source]') {
        reply = '## Selection start\n\n**Bold excerpt** and [guide](https://example.org/docs) with $x^2$.\n\n- First item\n- Second item\n\n```js\nif (x < y && ready) go();\n```\n\n| Key | Value |\n| --- | --- |\n| count | 42 |\n\nSelection end'
      } else if (text.endsWith('[e2e:markdown-native]')) {
        reply = text.includes('> ## Selection start') && text.includes('> ```js\n> if (x < y && ready) go();')
          ? 'Native Markdown received.' : 'Missing native Markdown.'
      } else if (text.endsWith('[e2e:markdown-note]')) {
        reply = text.includes('<quote>## Selection start') && text.includes('```js\nif (x &lt; y &amp;&amp; ready) go();')
          && text.includes('[guide](https://example.org/docs)') && text.includes('Selection end</quote>')
          ? '**Annotation received**' : 'Missing annotation Markdown.'
      } else if (text.includes('[e2e:body-selection]')) {
        reply = 'POST-CONTROLLED'
      } else if (text.endsWith('[e2e:side-session-reference]')) {
        const reference = options.messages.findLast(message => message.source?.kind === 'session-reference')
        const marker = reference?.content.filter(block => block.type === 'text').map(block => block.text).join('\n').match(/SIDE-ID-[a-f0-9-]{36}/)?.[0]
        reply = marker ? `Referenced side chat: ${marker}.` : 'The native session reference is missing.'
      } else if (text.endsWith('[e2e:mixed-references]')) {
        const received = ['document', 'annotation', 'reflow'].every(type => text.includes('<reference type="' + type + '"'))
          && text.includes('source="paper.pdf" page-start="1" page-end="1"')
          && text.includes('<answer>Controlled E2E reply.') && text.includes('<note>NOTE-MIXED-')
        reply = received ? 'Mixed document, annotation and reflow references reached the model adapter.' : 'Mixed context is missing.'
      } else if (text.endsWith('[e2e:document-quotes]')) {
        const received = ['document-notes.md', 'document-code.ts', 'document-plain.txt', 'Markdown excerpt marker.', 'code marker', 'Plain text excerpt marker'].every(value => text.includes(value))
        reply = received ? 'Document sources and complete excerpts reached the model adapter.' : 'Document context is missing.'
      } else if (text === '[e2e:reflow] Remember the conclusion code SIDENOTE_SIDE_BLUE.') {
        reply = 'Remembered SIDENOTE_SIDE_BLUE in this side conversation.'
      } else if (text === '[e2e:reflow] Return the remembered code as the final conclusion.') {
        const remembered = users.some(message => message.content.some(block => block.type === 'text' && questionBody(block.text) === '[e2e:reflow] Remember the conclusion code SIDENOTE_SIDE_BLUE.'))
        const priorReply = options.messages.some(message => message.role === 'assistant' && message.content.some(block => block.type === 'text' && block.text === 'Remembered SIDENOTE_SIDE_BLUE in this side conversation.'))
        reply = remembered && priorReply ? 'Conclusion: SIDENOTE_SIDE_BLUE.' : 'The prior side-conversation context is missing.'
      } else if (text.endsWith('Use the returned side conclusion in this main conversation.')) {
        const returned = options.messages.some(message => message.role === 'user' && message.source?.kind === 'user' && message.content.some(block => block.type === 'text' && block.text.includes('<answer>Conclusion: SIDENOTE_SIDE_BLUE.</answer>')))
        reply = returned ? 'Main received SIDENOTE_SIDE_BLUE.' : 'The returned side-conversation context is missing.'
      }
      yield { type: 'block-start', index: textIndex, blockType: 'text' }
      yield { type: 'text-delta', index: textIndex, text: reply }
      if (text.trimEnd().endsWith('[e2e:progress-stream]')) for (let i = 1; i <= 40; i++) {
        await holdResponse(options.signal, 600)
        const delta = `\n\nLive progress ${i}: a new step in the running main conversation.`
        reply += delta
        yield { type: 'text-delta', index: textIndex, text: delta }
      }
      if (text.trimEnd().endsWith('[e2e:steer-window]')) await holdResponse(options.signal, 4_000)
      if (text.trimEnd().endsWith('[e2e:hold]')) await holdResponse(options.signal)
      options.signal?.throwIfAborted()
      yield { type: 'block-end', index: textIndex, block: { type: 'text', text: reply } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  ctx.effect(() => ctx.llm.registerAdapter([provider], adapter))
}
