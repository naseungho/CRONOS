import { checkUser } from './_auth.js'
import { geminiSentences, Busy } from './_gemini.js'

const USER = '나승호'
const json = (res, code, obj) => {
  res.statusCode = code
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(obj))
}

export const createHandler = ({ fetch, checkUser, env }) => async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { error: 'method-not-allowed' })
  try {
    await checkUser(req.headers.authorization, { projectId: env.FIREBASE_PROJECT_ID, allowedUid: env.ALLOWED_UID })
  } catch {
    return json(res, 401, { error: 'unauthorized' })
  }
  const { text, history, context } = req.body ?? {}
  if (typeof text !== 'string' || !text || text.length > 500) return json(res, 400, { error: 'bad-request' })
  const turns = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)

  res.statusCode = 200
  res.setHeader('Content-Type', 'application/x-ndjson')
  try {
    const say = geminiSentences(
      { history: turns, text, user: USER, context: typeof context === 'string' ? context.slice(0, 1000) : '' },
      { key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite', fetch },
    )
    for await (const s of say) res.write(JSON.stringify({ say: s }) + '\n')
  } catch (e) {
    // error is a line in the stream: headers are already sent. Log only the message, never the request.
    console.error('chat failed:', e.message)
    res.write(JSON.stringify({ error: e instanceof Busy ? 'busy' : 'failed' }) + '\n')
  }
  res.end()
}

export default createHandler({ fetch: globalThis.fetch, checkUser, env: process.env })
