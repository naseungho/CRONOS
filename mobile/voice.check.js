// Run: node mobile/voice.check.js
import assert from 'node:assert/strict'
import { listenOnce, wakeRest } from './voice.js'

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

// inside the Android app: the native recognizer answers through window.__cronosHeard (null = mic permission refused)
const host = {}
const bridge = (answer) => ({ listen() { queueMicrotask(() => host.__cronosHeard(answer)) } })
assert.equal(await listenOnce({ android: bridge('일정 알려줘'), host }), '일정 알려줘')
assert.equal(await listenOnce({ android: bridge(''), host }), '')
await assert.rejects(listenOnce({ android: bridge(null), host }), { message: 'mic-denied' })

// "크로노스" call while the app is open: what follows the name is the command ('' = just the name, null = not a call)
assert.equal(wakeRest('크로노스 오늘 일정 알려줘'), '오늘 일정 알려줘')
assert.equal(wakeRest('크로노스야, 우유 사기 추가해줘'), '우유 사기 추가해줘')
assert.equal(wakeRest('크로노스'), '')
assert.equal(wakeRest('크로노스!'), '')
assert.equal(wakeRest('클로노스 날씨 어때'), '날씨 어때')
assert.equal(wakeRest('Chronos 날씨 어때'), '날씨 어때')
assert.equal(wakeRest('음 크로노스 날씨 어때'), '날씨 어때')
assert.equal(wakeRest('오늘 날씨 어때'), null)

console.log('voice: all checks passed')
