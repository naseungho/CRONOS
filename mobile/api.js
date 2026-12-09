const line = (s) => `[calm] ${s}`
const BUSY = line('지금 대화가 많아요. 잠시 뒤에 다시 말해 줘.')
const LOGIN = line('다시 로그인해 줘.')
const FAIL = line('대답을 못 받았어. 다시 말해 줘.')

const post = async (url, body, { token, fetch = globalThis.fetch }) =>
  fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

// Yields one "[cue] sentence" per line of the server's NDJSON stream; failures become one spoken-style line.
export async function* chat(history, text, context, opts) {
  let r
  try {
    r = await post('/api/chat', { text, history, context }, opts)
  } catch {
    return yield FAIL
  }
  if (r.status === 401) return yield LOGIN
  if (!r.ok || !r.body) return yield FAIL

  let said = 0
  const handle = (l) => {
    if (!l.trim()) return null
    let m
    try { m = JSON.parse(l) } catch { return null }
    if (m.say) { said++; return m.say }
    if (m.error) return m.error === 'busy' ? BUSY : FAIL
    return null
  }
  try {
    const dec = new TextDecoder()
    let buf = ''
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop()
      for (const l of lines) {
        const out = handle(l)
        if (out === BUSY || out === FAIL) return yield out
        if (out) yield out
      }
    }
    const out = handle(buf + dec.decode())
    if (out === BUSY || out === FAIL) return yield out
    if (out) yield out
  } catch {
    return yield FAIL
  }
  if (!said) yield FAIL
}

// One sentence -> blob URL of its mp3, or null (text stays, only the voice is skipped).
export async function voice(text, opts) {
  try {
    const r = await post('/api/tts', { text }, opts)
    return r.ok ? URL.createObjectURL(await r.blob()) : null
  } catch {
    return null
  }
}
