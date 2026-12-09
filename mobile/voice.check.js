// Run: node mobile/voice.check.js
import assert from 'node:assert/strict'
import { listenOnce } from './voice.js'

const fake = (fire) => class {
  start() { queueMicrotask(() => fire(this)) }
}

const heard = fake((r) => {
  r.onresult({ results: [[{ transcript: '안녕' }]] })
  r.onend()
})
assert.equal(await listenOnce({ Recognition: heard }), '안녕')

const quiet = fake((r) => { r.onerror({ error: 'no-speech' }); r.onend() })
assert.equal(await listenOnce({ Recognition: quiet }), '')

const denied = fake((r) => { r.onerror({ error: 'not-allowed' }); r.onend() })
await assert.rejects(listenOnce({ Recognition: denied }), { message: 'mic-denied' })

let cfg
const spy = class {
  start() { cfg = { lang: this.lang, interimResults: this.interimResults }; queueMicrotask(() => this.onend()) }
}
assert.equal(await listenOnce({ Recognition: spy }), '')
assert.deepEqual(cfg, { lang: 'ko-KR', interimResults: false })

console.log('voice: all checks passed')
