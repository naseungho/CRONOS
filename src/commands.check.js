// Run: node src/commands.check.js
import assert from 'node:assert/strict'
import { parseTodo, parseEvent, parseRemove, parseOpen, parseClose, YES, NO, dateLabel, normalizeHours, isTask, askTask } from './commands.js'

const now = new Date(2026, 9, 13, 21, 0) // 2026-10-13 (화) 21:00

for (const [cmd, text] of [
  ['장보기 할 일 추가해줘', '장보기'],
  ['할 일에 보고서 초안 작성 추가해줘', '보고서 초안 작성'],
  ['보고서 쓰기를 할 일에 추가해줘', '보고서 쓰기'],
  ['할 일 추가: 우유 사기', '우유 사기'],
  ['할일에 운동하기 좀 넣어줘', '운동하기'],
  ['할 일 추가해줘', ''],
  ['장보기 할 일 추가 해 줘', '장보기'],
]) assert.deepEqual(parseTodo(cmd), { text }, cmd)

assert.equal(parseTodo('할 일 알려줘'), null)
assert.equal(parseEvent('오늘 일정 알려줘', now), null)

for (const [cmd, date, time, title] of [
  ['내일 오후 3시에 팀 회의 일정 추가해줘', '2026-10-14', '15:00', '팀 회의'],
  ['오늘 저녁 7시 30분에 운동 일정 잡아줘', '2026-10-13', '19:30', '운동'],
  ['3시 반에 치과 일정 추가', '2026-10-13', '15:30', '치과'],
  ['10월 20일 오전 9시 보고서 마감 일정 등록해줘', '2026-10-20', '09:00', '보고서 마감'],
  ['금요일 14:00에 기획 회의 일정 넣어줘', '2026-10-16', '14:00', '기획 회의'],
  ['다음 주 월요일 10시에 주간 회의를 일정에 추가해줘', '2026-10-19', '10:00', '주간 회의'],
  ['1월 2일 낮 12시 점심 약속 일정 추가', '2027-01-02', '12:00', '점심 약속'],
  ['내일 팀 회의 일정 추가해줘', '2026-10-14', null, '팀 회의'],
  // Whisper output style (voice/listen.py)
  ['내일 오후 3시에 팀회의 일정 추가해줘.', '2026-10-14', '15:00', '팀회의'],
  ['오후 7시 30분의 운동 일정 잡아줘.', '2026-10-13', '19:30', '운동'],
  ['10월 20일 오전 9시에 보고서 마감 일정 등록 해줘.', '2026-10-20', '09:00', '보고서 마감'],
  ['크로노스. 내일 오후 3시에 팀회의 일정 추가하죠.'.replace('크로노스. ', ''), '2026-10-14', '15:00', '팀회의'],
  ['내일 오후 세시에 팀 회의 일정 추가해줘', '2026-10-14', '15:00', '팀 회의'],
  ['오전 열한 시 반에 병원 일정 잡아줄래', '2026-10-13', '11:30', '병원'],
  // spaced endings after the verb (speech recognizer output)
  ['내일 오후 3시에 테스트 회의 일정 추가 해 줘', '2026-10-14', '15:00', '테스트 회의'],
  ['내일 오후 3시에 팀 회의 일정 등록 해 주세요', '2026-10-14', '15:00', '팀 회의'],
]) assert.deepEqual(parseEvent(cmd, now), { date, time, title }, cmd)

for (const [cmd, want] of [
  ['크롬 실행해줘', { name: '크롬', want: undefined }],
  ['카톡 좀 켜줘', { name: '카톡', want: undefined }],
  ['크롬을 열어 줘.', { name: '크롬', want: undefined }],
  ['Visual Studio Code 실행', { name: 'Visual Studio Code', want: undefined }],
  ['다운로드 폴더 열어줘', { name: '다운로드', want: 'folder' }],
  ['프로젝트 기획안 파일을 열어줘', { name: '프로젝트 기획안', want: 'file' }],
  ['계산기 띄워줘', { name: '계산기', want: undefined }],
]) assert.deepEqual(parseOpen(cmd), want, cmd)
for (const cmd of ['음악 틀어줘', '오늘 일정 알려줘', '장보기 할 일 추가해줘', '날씨 어때?']) assert.equal(parseOpen(cmd), null, cmd)

for (const [cmd, name] of [['크롬 꺼줘', '크롬'], ['카톡 좀 종료해줘', '카톡'], ['메모장을 닫아 줘.', '메모장'], ['디스코드 꺼', '디스코드'], ['음악 그만', '음악']])
  assert.deepEqual(parseClose(cmd), { name }, cmd)
for (const cmd of ['크롬 실행해줘', '오늘 일정 알려줘', '장보기 할 일 추가해줘']) assert.equal(parseClose(cmd), null, cmd)
for (const cmd of ['응', '네 종료해', '강제로 꺼줘']) assert.ok(YES.test(cmd), cmd)
for (const cmd of ['아니', '취소해', '그냥 둬']) assert.ok(NO.test(cmd) && !YES.test(cmd), cmd)

assert.equal(normalizeHours('한 시간 뒤 세시'), '한 시간 뒤 3시') // 시간(hour-duration) is left alone
assert.equal(dateLabel('2026-10-14', now), '내일')
assert.equal(dateLabel('2026-10-20', now), '10월 20일 (화)')

for (const [cmd, kind, name] of [
  ['장보기 할 일 삭제해줘', 'todo', '장보기'],
  ['할 일에서 우유 사기 지워줘', 'todo', '우유 사기'],
  ['운동하기를 할 일에서 빼줘.', 'todo', '운동하기'],
  ['할 일 지워줘', 'todo', ''],
  ['내일 오후 3시 팀 회의 일정 취소해줘', 'event', '팀 회의'],
  ['치과 일정 삭제해 줘', 'event', '치과'],
  ['10월 20일 보고서 마감 일정 지워줘', 'event', '보고서 마감'],
  ['오후 세 시에 병원 일정 취소', 'event', '병원'],
]) assert.deepEqual(parseRemove(cmd), { kind, name }, cmd)
assert.equal(parseRemove('장보기 할 일 추가해줘'), null)
assert.equal(parseRemove('오늘 일정 알려줘'), null)
assert.equal(parseTodo('장보기 할 일 삭제해줘'), null)

// a to-do must say what to do: "우유" is asked back, "우유 사기" is saved
for (const t of ['우유 사기', '장보기', '병원 가기', '운동하기', '운동', '영어 공부', '방 청소', '빨래', '수학 숙제', '엄마한테 전화', '치과 예약', '책상 정리', '발표 준비'])
  assert.equal(isTask(t), true, t)
for (const t of ['우유', '계란', '보고서', '엄마'])
  assert.equal(isTask(t), false, t)
assert.equal(askTask('우유'), '‘우유’로 무엇을 할까요? 예: 우유 사기')
assert.equal(askTask('계란'), '‘계란’으로 무엇을 할까요? 예: 계란 사기')

console.log('commands: all checks passed')
