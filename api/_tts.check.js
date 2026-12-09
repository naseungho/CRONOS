// Run: node api/_tts.check.js
import assert from 'node:assert/strict'
import { createHandler } from './tts.js'
import { Unauthorized } from './_auth.js'

const enc = new TextEncoder()
// Fish answers with mp3 bytes in pieces, as the network would
const okFetch = (seen = {}) => async (url, init) => {
  Object.assign(seen, { url, init })
  const body = new ReadableStream({ start(c) { c.enqueue(enc.encode('ID3-a')); c.enqueue(enc.encode('b-end')); c.close() } })
  return new Response(body, { status: 200 })
}
const status = (s) => async () => new Response('', { status: s })

const run = async (h, req) => {
  const res = { statusCode: 200, headers: {}, chunks: [], setHeader(k, v) { this.headers[k] = v }, write(c) { this.chunks.push(c) }, end(c) { if (c) this.chunks.push(c) } }
  await h(req, res)
  return { statusCode: res.statusCode, headers: res.headers, text: Buffer.concat(res.chunks.map((c) => Buffer.from(c))).toString() }
}
const env = { FIREBASE_PROJECT_ID: 'p', ALLOWED_UID: 'u', FISH_API_KEY: 'fish-secret-key', FISH_VOICE_ID: 'voice-1', FISH_TTS_MODEL: 'm1' }
const ok = async () => 'u'
const nope = async () => { throw new Unauthorized() }
const post = (body, authorization = 'Bearer t') => ({ method: 'POST', headers: { authorization }, body })
const mk = (checkUser, fetch = okFetch()) => createHandler({ fetch, checkUser, env })

// keep the test output clean; capture what would be logged so we can check it never holds the key or the text
const logs = []
const realError = console.error
console.error = (...a) => logs.push(a.join(' '))

// 1. no token -> 401
let r = await run(mk(nope), post({ text: 'hi' }, undefined))
assert.equal(r.statusCode, 401); assert.deepEqual(JSON.parse(r.text), { error: 'unauthorized' })

// 2. text limits and method
r = await run(mk(ok), post({ text: '' }))
assert.equal(r.statusCode, 400); assert.deepEqual(JSON.parse(r.text), { error: 'bad-request' })
r = await run(mk(ok), post({ text: 'x'.repeat(301) }))
assert.equal(r.statusCode, 400)
r = await run(mk(ok), post({ text: 5 }))
assert.equal(r.statusCode, 400)
r = await run(mk(ok), { method: 'GET', headers: {} })
assert.equal(r.statusCode, 405)

// 3. 300 characters is allowed; request shape to Fish; mp3 streamed through as audio/mpeg
const seen = {}
r = await run(mk(ok, okFetch(seen)), post({ text: '[happy] ' + 'x'.repeat(291) }))
assert.equal(r.statusCode, 200)
assert.equal(r.headers['Content-Type'], 'audio/mpeg')
assert.equal(r.text, 'ID3-ab-end')
assert.equal(seen.url, 'https://api.fish.audio/v1/tts')
assert.equal(seen.init.method, 'POST')
assert.equal(seen.init.headers.Authorization, 'Bearer fish-secret-key')
assert.equal(seen.init.headers.model, 'm1')
assert.deepEqual(JSON.parse(seen.init.body), { text: '[happy] ' + 'x'.repeat(291), reference_id: 'voice-1', format: 'mp3', latency: 'balanced' })

// 4. Fish 402 -> 502 no-credit; other Fish failure and network error -> 502 tts
r = await run(mk(ok, status(402)), post({ text: '비밀문장' }))
assert.equal(r.statusCode, 502); assert.deepEqual(JSON.parse(r.text), { error: 'no-credit' })
r = await run(mk(ok, status(500)), post({ text: '비밀문장' }))
assert.equal(r.statusCode, 502); assert.deepEqual(JSON.parse(r.text), { error: 'tts' })
r = await run(mk(ok, async () => { throw new TypeError('fetch failed') }), post({ text: '비밀문장' }))
assert.equal(r.statusCode, 502); assert.deepEqual(JSON.parse(r.text), { error: 'tts' })

// logs: Fish status number only, never the key or the request text
console.error = realError
assert.ok(logs.some((l) => l.includes('402')))
assert.ok(logs.some((l) => l.includes('500')))
assert.ok(!logs.join('\n').includes('fish-secret-key'))
assert.ok(!logs.join('\n').includes('비밀문장'))

console.log('tts: all checks passed')
