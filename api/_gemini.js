// Underscore prefix: Vercel must not deploy this file as a public function.
import { persona, voicedSentences } from '../src/persona.js'

export class Busy extends Error {}

// Gemini's SSE body ("data: {json}\n\n") as text pieces; lines can be split across network chunks.
async function* textPieces(body) {
  const dec = new TextDecoder()
  let buf = ''
  const pieces = function* (lines) {
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const parts = JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts ?? []
      for (const p of parts) if (p.text) yield p.text
    }
  }
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop()
    yield* pieces(lines)
  }
  yield* pieces((buf + dec.decode()).split('\n'))
}

export async function* geminiSentences({ history, text, user, context }, { key, model, fetch }) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    // key in a header, not the URL, so it never lands in logs
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: persona(user, context) }] },
      contents: [...history.slice(-12), { role: 'user', content: text }].map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { temperature: 0.8, maxOutputTokens: 200 },
    }),
  })
  if (res.status === 429) throw new Busy()
  if (!res.ok) throw new Error(`gemini ${res.status}`)
  yield* voicedSentences(textPieces(res.body))
}
