// Run: node src/persona.check.js
import assert from 'node:assert/strict'
import { voicedSentences, stripCues, chatContext } from './persona.js'

const from = (...parts) => (async function* () { yield* parts })()
const all = async (g) => { const out = []; for await (const s of g) out.push(s); return out }
assert.deepEqual(await all(voicedSentences(from('happy] 와! 축하', '해! 대단하다.'), '[')), ['[happy] 와!', '[happy] 축하해!', '[happy] 대단하다.'])
assert.deepEqual(await all(voicedSentences(from('아, [sad] 힘들었구나. 쉬어.'))), ['[sad] 아, 힘들었구나.', '[sad] 쉬어.'])
assert.deepEqual(await all(voicedSentences(from('그냥 말. [foo] 이상한 표시.'))), ['[calm] 그냥 말.', '[calm] 이상한 표시.'])
assert.deepEqual(await all(voicedSentences(from('**굵게** 😀 끝'))), ['[calm] 굵게  끝']) // same as the old clean(): two spaces
assert.equal(stripCues('[happy] 와! [sad] 음'), '와! 음')
assert.match(chatContext(new Date(2026, 11, 8, 17, 0), [{ time: '15:00', title: '팀 회의' }], [{ text: '장보기', done: false }, { text: '끝난 일', done: true }], null),
  /12월 8일.*날씨 정보 없음 \/ 오늘 일정: 15:00 팀 회의 \/ 남은 할 일: 장보기$/)
console.log('persona: all checks passed')
