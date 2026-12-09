import { checkUser } from './_auth.js'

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
  const { text } = req.body ?? {}
  if (typeof text !== 'string' || !text || text.length > 300) return json(res, 400, { error: 'bad-request' })

  let r
  try {
    r = await fetch('https://api.fish.audio/v1/tts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.FISH_API_KEY}`, model: env.FISH_TTS_MODEL, 'content-type': 'application/json' },
      body: JSON.stringify({ text, reference_id: env.FISH_VOICE_ID, format: 'mp3', latency: 'balanced' }),
    })
  } catch {
    console.error('tts failed: network')
    return json(res, 502, { error: 'tts' })
  }
  // log only the status number, never the key or the text
  if (!r.ok) {
    console.error('tts failed: fish', r.status)
    return json(res, 502, { error: r.status === 402 ? 'no-credit' : 'tts' })
  }

  res.statusCode = 200
  res.setHeader('Content-Type', 'audio/mpeg')
  try {
    for await (const chunk of r.body) res.write(chunk)
  } catch {
    // headers are already sent: just end the stream
    console.error('tts stream broke')
  }
  res.end()
}

export default createHandler({ fetch: globalThis.fetch, checkUser, env: process.env })
