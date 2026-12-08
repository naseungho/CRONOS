// Run: node mobile/api.check.js
import assert from 'node:assert/strict'
import { chat, voice } from './api.js'

const collect = async (g) => { const out = []; for await (const s of g) out.push(s); return out }
const ndjson = (...lines) => new Response(lines.join('\n') + '\n', { status: 200, headers: { 'content-type': 'application/x-ndjson' } })
const run = (fetch, token = async () => 't') => collect(chat([], '안녕', '', { token, fetch }))
const BUSY = '[calm] 지금 대화가 많아요. 잠시 뒤에 다시 말해 줘.'
const FAIL = '[calm] 대답을 못 받았어. 다시 말해 줘.'

// two sentences, request shape
let seen
assert.deepEqual(
  await run(async (url, init) => { seen = { url, init }; return ndjson('{"say":"[happy] 안녕!"}', '{"say":"[calm] 잘 지냈어?"}') }),
  ['[happy] 안녕!', '[calm] 잘 지냈어?'],
)
assert.equal(seen.url, '/api/chat')
assert.equal(seen.init.method, 'POST')
assert.equal(seen.init.headers.Authorization, 'Bearer t')
assert.deepEqual(JSON.parse(seen.init.body), { text: '안녕', history: [], context: '' })

// a line split across chunks still parses
const chunked = new Response(new ReadableStream({
  start(c) { const e = new TextEncoder(); c.enqueue(e.encode('{"say":"[calm] 하')); c.enqueue(e.encode('나"}\n')); c.close() },
}))
assert.deepEqual(await run(async () => chunked), ['[calm] 하나'])

// error lines
assert.deepEqual(await run(async () => ndjson('{"say":"[calm] 음"}', '{"error":"busy"}')), ['[calm] 음', BUSY])
assert.deepEqual(await run(async () => ndjson('{"error":"failed"}')), [FAIL])
assert.deepEqual(await run(async () => new Response('{"error":"unauthorized"}', { status: 401 })), ['[calm] 다시 로그인해 줘.'])
assert.deepEqual(await run(async () => { throw new TypeError('network') }), [FAIL])
assert.deepEqual(await run(async () => ndjson()), [FAIL]) // empty reply

// token function is called fresh on every request
let n = 0
const token = async () => `tok${++n}`
const auths = []
const f = async (_, init) => { auths.push(init.headers.Authorization); return ndjson('{"say":"[calm] 응"}') }
await run(f, token); await run(f, token)
assert.deepEqual(auths, ['Bearer tok1', 'Bearer tok2'])

// voice
const created = []
URL.createObjectURL = (b) => { created.push(b); return 'blob:fake' }
let vseen
const ok = async (url, init) => { vseen = { url, init }; return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }) }
assert.equal(await voice('안녕', { token: async () => 'v', fetch: ok }), 'blob:fake')
assert.equal(vseen.url, '/api/tts')
assert.equal(vseen.init.headers.Authorization, 'Bearer v')
assert.deepEqual(JSON.parse(vseen.init.body), { text: '안녕' })
assert.equal(created.length, 1)
assert.equal(await voice('안녕', { token: async () => 'v', fetch: async () => new Response('{"error":"no-credit"}', { status: 502 }) }), null)
assert.equal(await voice('안녕', { token: async () => 'v', fetch: async () => { throw new Error('x') } }), null)

console.log('api: all checks passed')
