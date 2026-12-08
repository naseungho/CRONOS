// 대화 모드: friend-style small talk through a local Ollama model (nothing leaves this PC).
// EXAONE 3.5 is LG's Korean-first model; qwen3:4b on this PC is a thinking-only build that spends ~25 s per reply.
import { persona, voicedSentences } from './persona.js'

export const CHAT_MODEL = 'exaone3.5:7.8b'
const OLLAMA = 'http://127.0.0.1:11434/api/chat'

const KEEP = 12 // past messages sent along (6 exchanges), enough to follow the conversation

// load the model onto the GPU when 대화 모드 turns on, so the first reply doesn't wait ~10 s for it
export const warmUp = () => fetch(OLLAMA, { method: 'POST', body: JSON.stringify({ model: CHAT_MODEL, messages: [], keep_alive: '30m' }) }).catch(() => {})

// Yields the reply sentence by sentence while the model is still writing, so CRONOS can start talking after the
// first one (~0.3 s) instead of after the whole reply (~1 s).
// history: [{ role: 'user' | 'assistant', content }], oldest first
export async function* chatSentences(history, text, { user, context }) {
  const r = await fetch(OLLAMA, {
    method: 'POST',
    body: JSON.stringify({
      model: CHAT_MODEL,
      stream: true,
      keep_alive: '30m', // stays loaded on the GPU between turns; the first reply after that takes a few seconds longer
      options: { temperature: 0.8, num_predict: 120 },
      // the reply is pre-started with "[" so it has to open with its emotion cue (EXAONE often left the first sentence bare)
      messages: [{ role: 'system', content: persona(user, context) }, ...history.slice(-KEEP), { role: 'user', content: text }, { role: 'assistant', content: '[' }],
    }),
  })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Ollama ${r.status}`)
  // the stream is one JSON object per line: { message: { content: '<next few characters>' }, done }
  async function* texts() {
    let rest = ''
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()
      for (const line of lines.filter(Boolean)) yield JSON.parse(line).message?.content ?? ''
    }
  }
  yield* voicedSentences(texts(), '[')
}
