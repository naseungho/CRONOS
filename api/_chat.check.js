// Run: node api/_chat.check.js
import assert from 'node:assert/strict'
import { geminiSentences, Busy } from './_gemini.js'
import { createHandler } from './chat.js'
import { Unauthorized } from './_auth.js'
import { persona } from './../src/persona.js'

const enc = new TextEncoder()
const ev = (t) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] })}\n\n`
// SSE bytes cut at arbitrary points, as the network would
const sseFetch = (raw, seen = {}) => async (url, init) => {
  Object.assign(seen, { url, init })
  const cut = [7, 40, 41].concat(raw.length)
  const body = new ReadableStream({ start(c) { let p = 0; for (const i of cut) { c.enqueue(enc.encode(raw.slice(p, i))); p = i } c.close() } })
  return new Response(body, { status: 200 })
}
const collect = async (it) => { const out = []; for await (const s of it) out.push(s); return out }

// 1. sentences + request shape
const seen = {}
const raw = ev('[excited] 와! 정말') + ev(' 축하해!')
const history = [{ role: 'user', content: '안녕' }, { role: 'assistant', content: '[happy] 안녕!' }]
const out = await collect(geminiSentences({ history, text: '나 합격했어!', user: '나승호', context: '밤' }, { key: 'K', model: 'm1', fetch: sseFetch(raw, seen) }))
assert.deepEqual(out, ['[excited] 와!', '[excited] 정말 축하해!'])
assert.ok(seen.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/m1:streamGenerateContent?alt=sse'))
assert.ok(!seen.url.includes('K'))
assert.equal(seen.init.headers['x-goog-api-key'], 'K')
const body = JSON.parse(seen.init.body)
assert.equal(body.systemInstruction.parts[0].text, persona('나승호', '밤'))
assert.deepEqual(body.contents.map((c) => c.role), ['user', 'model', 'user'])
assert.equal(body.contents.at(-1).parts[0].text, '나 합격했어!')
assert.deepEqual(body.generationConfig, { temperature: 0.8, maxOutputTokens: 200 })

// 2. only the last 12 history items
const long = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: String(i) }))
await collect(geminiSentences({ history: long, text: 'x', user: 'u', context: '' }, { key: 'K', model: 'm', fetch: sseFetch(ev('hi'), seen) }))
assert.equal(JSON.parse(seen.init.body).contents.length, 13)

// 3. 429 -> Busy, other -> Error
const status = (s) => async () => new Response('', { status: s })
await assert.rejects(collect(geminiSentences({ history: [], text: 'x', user: 'u', context: '' }, { key: 'K', model: 'm', fetch: status(429) })), Busy)
await assert.rejects(collect(geminiSentences({ history: [], text: 'x', user: 'u', context: '' }, { key: 'K', model: 'm', fetch: status(500) })), /gemini 500/)

// handler
const run = async (h, req) => {
  const res = { statusCode: 200, headers: {}, chunks: [], setHeader(k, v) { this.headers[k] = v }, write(c) { this.chunks.push(c) }, end(c) { if (c) this.chunks.push(c) } }
  await h(req, res)
  return { ...res, text: res.chunks.join('') }
}
const env = { FIREBASE_PROJECT_ID: 'p', ALLOWED_UID: 'u', GEMINI_API_KEY: 'K' }
const ok = async () => 'u'
const nope = async () => { throw new Unauthorized() }
const post = (body, authorization = 'Bearer t') => ({ method: 'POST', headers: { authorization }, body })
const mk = (checkUser, fetch = sseFetch(raw)) => createHandler({ fetch, checkUser, env })

let r = await run(mk(nope), post({ text: 'hi' }, undefined))
assert.equal(r.statusCode, 401); assert.deepEqual(JSON.parse(r.text), { error: 'unauthorized' })
r = await run(mk(ok), post({ text: '' }))
assert.equal(r.statusCode, 400); assert.deepEqual(JSON.parse(r.text), { error: 'bad-request' })
r = await run(mk(ok), post({ text: 'x'.repeat(501) }))
assert.equal(r.statusCode, 400)
r = await run(mk(ok), { method: 'GET', headers: {} })
assert.equal(r.statusCode, 405)
r = await run(mk(ok), post({ text: '나 합격했어!', history: history }))
assert.equal(r.statusCode, 200)
assert.equal(r.headers['Content-Type'], 'application/x-ndjson')
assert.deepEqual(r.text.trim().split('\n').map((l) => JSON.parse(l)), [{ say: '[excited] 와!' }, { say: '[excited] 정말 축하해!' }])
r = await run(mk(ok, status(429)), post({ text: 'hi' }))
assert.deepEqual(JSON.parse(r.text), { error: 'busy' })
r = await run(mk(ok, status(500)), post({ text: 'hi' }))
assert.deepEqual(JSON.parse(r.text), { error: 'failed' })

console.log('chat: all checks passed')
