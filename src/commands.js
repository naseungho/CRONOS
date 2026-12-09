// Turns Korean commands like "내일 오후 3시에 팀 회의 일정 추가해줘" into structured add requests.
// ponytail: rule-based parser; swap for an LLM call when phrasing gets too varied for regexes

const ADD = /(추가|넣어|등록|잡아|저장)/
// the verb plus whatever ending follows it (추가해줘 / 추가 해 줘 / 추가하죠 / 잡아줄래 …)
const VERB = /(?:을|를)?\s*(?:추가|넣어|등록|잡아|저장)(?:\s*(?:해|하|줘|주|줄)\S*)*\S*[.!?~]*/g
const WEEKDAYS = '일월화수목금토'
const pad = (n) => String(n).padStart(2, '0')

// leftover filler around the extracted title/text
const tidy = (s) =>
  s.replace(/\s+/g, ' ').trim()
    .replace(/^[:：,\s]+|[:：,\s]+$/g, '')
    .replace(/^(?:에|에다가?|으로|로|의)\s+/, '') // "30분의 운동" — Whisper often hears 에 as 의
    .replace(/\s*좀$/, '')
    .replace(/\s*(?:이라는|라는)$/, '')
    .replace(/(?:을|를)$/, '')
    .trim()

export function parseTodo(cmd) {
  if (!/할\s?일/.test(cmd) || !ADD.test(cmd)) return null
  const text = tidy(cmd.replace(/할\s?일\s*(?:목록)?\s*(?:에다가?|에|으로|로)?/g, ' ').replace(VERB, ' '))
  return { text }
}

// "장보기 추가해줘" — an add verb with neither 할 일 nor 일정; callers try it after events and removals
export function parseBareTodo(cmd) {
  if (!ADD.test(cmd)) return null
  return { text: tidy(cmd.replace(VERB, ' ')) }
}

// A to-do says what to do: "우유 사기" / "운동" yes, a bare thing like "우유" no.
// ponytail: ending + word list, add words to ACTS when a real to-do gets asked back
const ACTS = /(?:기|운동|공부|청소|빨래|숙제|설거지|산책|독서|정리|준비|연습|복습|예습|전화|연락|예약|신청|제출|확인|결제|수리|세탁|면접|상담|진료)$/
export const isTask = (text) => ACTS.test(text.trim())
// the ask-back when it isn't one; 로/으로 follows the last syllable (우유로, 계란으로)
export const askTask = (text) => {
  const j = (text.charCodeAt(text.length - 1) - 0xac00) % 28
  return `‘${text}’${j > 0 && j !== 8 ? '으로' : '로'} 무엇을 할까요? 예: ${text} 사기`
}

// "세 시", "열한시" → "3시": speech recognizers sometimes write native-Korean hour numbers in Hangul
const HOURS = { 열한: 11, 열두: 12, 열: 10, 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 }
export const normalizeHours = (s) =>
  s.replace(/(^|[^가-힣])(열한|열두|열|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*시(?![간작])/g, (_, pre, w) => `${pre}${HOURS[w]}시`)

export function parseEvent(cmd, now) {
  if (!/일정/.test(cmd) || !ADD.test(cmd)) return null
  cmd = normalizeHours(cmd)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let date = new Date(today)
  let s = cmd

  // ── date ──
  const rel = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }
  let m
  if ((m = s.match(/(오늘|내일|모레|글피)/))) {
    date.setDate(date.getDate() + rel[m[1]])
  } else if ((m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/))) {
    date = new Date(today.getFullYear(), m[1] - 1, +m[2])
    if (date < today) date.setFullYear(date.getFullYear() + 1)
  } else if ((m = s.match(/(\d{1,2})\s*일(?!정)/))) {
    date = new Date(today.getFullYear(), today.getMonth(), +m[1])
    if (date < today) date.setMonth(date.getMonth() + 1)
  } else if ((m = s.match(/(다음\s?주\s*)?([월화수목금토일])요일/))) {
    const mon = (d) => (d + 6) % 7 // Monday-based week index
    const target = mon(WEEKDAYS.indexOf(m[2])), cur = mon(today.getDay())
    // "다음 주 X" = X in the following calendar week; bare "X요일" = the upcoming one
    const ahead = m[1] ? 7 - cur + target : (target - cur + 7) % 7
    date.setDate(date.getDate() + ahead)
  }
  if (m) s = s.replace(m[0], ' ')

  // ── time ──
  let time = null
  if ((m = s.match(/(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분|(반))?\s*(?:에|부터)?/))) {
    let h = +m[2]
    const min = m[4] ? 30 : +(m[3] ?? 0)
    const ap = m[1]
    if (['오후', '저녁', '밤'].includes(ap) && h < 12) h += 12
    else if (ap === '낮' && h <= 6) h += 12
    else if (['오전', '새벽', '아침'].includes(ap) && h === 12) h = 0
    else if (!ap && h >= 1 && h <= 6) h += 12 // ponytail: bare "3시" means 15:00 in daily speech; ask instead if this misfires
    time = `${pad(h % 24)}:${pad(min)}`
  } else if ((m = s.match(/(\d{1,2}):(\d{2})\s*(?:에|부터)?/))) {
    time = `${pad(+m[1])}:${m[2]}`
  }
  if (m) s = s.replace(m[0], ' ')

  const title = tidy(s.replace(/일정\s*(?:에다가?|에|으로|로)?/g, ' ').replace(VERB, ' '))
  const ymd = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return { date: ymd, time, title }
}

// "장보기 할 일 삭제해줘", "할 일에서 우유 사기 지워줘", "내일 3시 치과 일정 취소해줘" → { kind, name }
// Dates and times are dropped from the name: the event is found by its title.
const REMOVE = /(?:을|를)?\s*(?:삭제|지워|지우|취소|빼|없애)\S*(?:\s+(?:해|하|줘|주|줄)\S*)*[.!?~]*/g
export function parseRemove(cmd) {
  const kind = /할\s?일/.test(cmd) ? 'todo' : /일정/.test(cmd) ? 'event' : null
  if (!kind || !cmd.match(REMOVE)) return null
  const name = tidy(normalizeHours(cmd)
    .replace(/(?:할\s?일|일정)\s*(?:목록)?\s*(?:에서|중에|에)?/g, ' ')
    .replace(REMOVE, ' ')
    .replace(/(?:오늘|내일|모레|글피)|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:오전|오후|아침|낮|저녁|밤|새벽)?\s*\d{1,2}\s*시\s*(?:\d{1,2}\s*분|반)?|\d{1,2}:\d{2}/g, ' ')
    .replace(/^\s*(?:에|의)\s+/, ' '))
  return { kind, name }
}

// "크롬 실행해줘", "카톡 좀 켜줘", "다운로드 폴더 열어줘", "기획안 파일 열어줘" → { name, want }
// 틀어 is left out on purpose: "음악 틀어줘" plays music instead of opening the Music folder
const OPEN = /^(.+?)\s*(?:좀\s*)?(?:실행|열어|켜|띄워|시작)(?:\s*(?:해|줘|주|줄|봐|시켜)\S*)?[.!?~]*$/
export function parseOpen(cmd) {
  const m = cmd.trim().match(OPEN)
  if (!m) return null
  let name = m[1].trim().replace(/\s*(?:을|를|좀)$/, '').trim()
  let want
  const kind = name.match(/\s*(폴더|파일)$/)
  if (kind) {
    want = kind[1] === '폴더' ? 'folder' : 'file'
    name = name.slice(0, kind.index).trim().replace(/(?:을|를)$/, '')
  }
  return name ? { name, want } : null
}

// "크롬 꺼줘", "카톡 종료해줘", "메모장 닫아줘" → { name }
const CLOSE = /^(.+?)\s*(?:좀\s*)?(?:종료|꺼|끄|닫아|닫|그만)(?:\s*(?:해|줘|주|줄|봐|시켜|기)\S*)?[.!?~]*$/
export function parseClose(cmd) {
  const m = cmd.trim().match(CLOSE)
  const name = m?.[1].trim().replace(/\s*(?:을|를|좀)$/, '').trim()
  return name ? { name } : null
}

// Answers to "강제로 종료할까요?"
export const YES = /^\s*(?:응|어|네|예|그래|좋아|ㅇㅇ|해줘|해|강제로|종료해|꺼|부탁해)/
export const NO = /^\s*(?:아니|아냐|취소|됐어|하지\s*마|그냥\s*둬|놔둬)/

// "오늘" / "내일" / "모레" or "10월 17일 (금)" for replies
export function dateLabel(ymd, now) {
  const [y, mo, d] = ymd.split('-').map(Number)
  const target = new Date(y, mo - 1, d)
  const diff = Math.round((target - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5)
  return ['오늘', '내일', '모레'][diff] ?? `${mo}월 ${d}일 (${WEEKDAYS[target.getDay()]})`
}
