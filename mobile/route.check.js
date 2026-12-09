// Run: node mobile/route.check.js
import assert from 'node:assert/strict'
import { route } from './route.js'

const now = new Date(2026, 9, 13, 21, 0)

assert.deepEqual(route('장보기 할 일 추가해줘', now), { kind: 'todo', todo: { text: '장보기' } })
assert.deepEqual(route('내일 오후 3시에 팀 회의 일정 추가해줘', now), {
  kind: 'event',
  event: { date: '2026-10-14', time: '15:00', title: '팀 회의' },
})
assert.deepEqual(route('치과 일정 취소해줘', now), { kind: 'remove', remove: { kind: 'event', name: '치과' } })
// no 할 일 / 일정 word: a bare "X 추가해줘" is a todo, never chat (chat would only pretend to add it)
assert.deepEqual(route('장보기 추가해줘', now), { kind: 'todo', todo: { text: '장보기' } })
assert.deepEqual(route('우유 사기 넣어 줘', now), { kind: 'todo', todo: { text: '우유 사기' } })
for (const cmd of ['내일 일정 많아서 피곤해', '오늘 일정 알려줘', '날씨 어때'])
  assert.deepEqual(route(cmd, now), { kind: 'chat', text: cmd }, cmd)

// "대화 모드" / "비서 모드로 바꿔줘" switch modes, like the desktop's mode button
assert.deepEqual(route('대화 모드', now), { kind: 'mode', mode: 'chat' })
assert.deepEqual(route('대화모드로 바꿔줘', now), { kind: 'mode', mode: 'chat' })
assert.deepEqual(route('비서 모드로 바꿔줘', now), { kind: 'mode', mode: 'assistant' })

// "카톡 열어줘" / "기획안 파일 열어줘": an app or a file on the phone (the desktop's parseOpen)
assert.deepEqual(route('카카오톡 열어줘', now), { kind: 'open', open: { name: '카카오톡', want: undefined } })
assert.deepEqual(route('기획안 파일 열어줘', now), { kind: 'open', open: { name: '기획안', want: 'file' } })
assert.deepEqual(route('장보기 추가해줘', now), { kind: 'todo', todo: { text: '장보기' } })

console.log('route: all checks passed')
