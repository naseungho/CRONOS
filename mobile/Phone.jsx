import { useEffect, useRef, useState } from 'react'
import { Sun, CloudSun, Cloud, CloudFog, CloudSnow, CloudLightning, CloudRain } from 'lucide-react'
import { dateLabel, isTask, askTask } from '../src/commands.js'
import { addEvent, addTodo, idToken, onUser, removeEvent, removeTodo, signInEmail, upcomingEvents, watchEvents, watchTodos } from '../src/firebase.js'
import { chatContext, stripCues } from '../src/persona.js'
import { CITY, describe, fetchWeather } from '../src/weather.js'
import { chat, voice } from './api.js'
import { route } from './route.js'
import { listenOnce } from './voice.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAYS = ['일', '월', '화', '수', '목', '금', '토']
const icon = (c) => (c <= 1 ? Sun : c === 2 ? CloudSun : c === 3 ? Cloud : c <= 48 ? CloudFog
  : (c >= 71 && c <= 77) || c === 85 || c === 86 ? CloudSnow : c >= 95 ? CloudLightning : CloudRain)
const MIC_FAIL = '마이크를 쓸 수 없어요. 글로 써 주세요.'
const NOT_FOUND_LOGIN = ['auth/wrong-password', 'auth/invalid-credential', 'auth/user-not-found']

// Adds/removes for add/remove routes; returns the confirmation or prompt line (spoken with a cue).
async function act(r, uid, now, todos) {
  if (r.kind === 'todo') {
    if (!r.todo.text) return '[calm] 어떤 할 일을 추가할까요? 예: “장보기 할 일 추가해줘”'
    if (!isTask(r.todo.text)) return `[calm] ${askTask(r.todo.text)}`
    await addTodo(uid, r.todo.text)
    return `[happy] ‘${r.todo.text}’를 할 일에 추가했어요.`
  }
  if (r.kind === 'event') {
    const ev = r.event
    if (!ev.title) return '[calm] 어떤 일정을 추가할까요? 예: “내일 오후 3시에 팀 회의 일정 추가해줘”'
    if (!ev.time) return `[calm] ‘${ev.title}’ 일정을 몇 시로 넣을까요? 시간을 넣어 다시 말해 주세요. 예: “${dateLabel(ev.date, now)} 오후 3시에 ${ev.title} 일정 추가해줘”`
    await addEvent(uid, ev.date, ev.time, ev.title)
    return `[happy] ${dateLabel(ev.date, now)} ${ev.time}에 ‘${ev.title}’ 일정을 추가했어요.`
  }
  const rm = r.remove
  const what = rm.kind === 'todo' ? '할 일' : '일정'
  if (!rm.name) return `[calm] 어떤 ${what}을 지울까요? 예: “장보기 ${what} 삭제해줘”`
  const key = (s) => s.replace(/\s+/g, '')
  const hit = (label) => (x) => key(label(x)).includes(key(rm.name)) || key(rm.name).includes(key(label(x)))
  if (rm.kind === 'todo') {
    const t = [...todos].sort((a, b) => a.done - b.done).find(hit((t) => t.text))
    if (!t) return `[calm] 오늘 할 일에서 ‘${rm.name}’을(를) 찾지 못했어요.`
    await removeTodo(uid, t.id)
    return `[happy] ‘${t.text}’를 할 일에서 지웠어요.`
  }
  const ev = (await upcomingEvents(uid, ymd(now))).find(hit((e) => e.title))
  if (!ev) return `[calm] 앞으로의 일정에서 ‘${rm.name}’을(를) 찾지 못했어요.`
  await removeEvent(uid, ev.id)
  return `[happy] ${dateLabel(ev.date, now)} ${ev.time} ‘${ev.title}’ 일정을 지웠어요.`
}

function Login() {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setErr('')
    try { await signInEmail(email, pw) } catch (x) {
      setErr(NOT_FOUND_LOGIN.includes(x.code) ? '이메일이나 비밀번호가 맞지 않아요' : `로그인하지 못했어요 (${x.code ?? x.message})`)
    }
  }
  return (
    <form className="phone login" onSubmit={submit}>
      <div className="word">CRONOS</div>
      <p>노트북 CRONOS와 같은 계정으로 로그인하면<br />일정과 할 일이 함께 보여요.</p>
      <input className="field" type="email" placeholder="이메일" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input className="field" type="password" placeholder="비밀번호" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      <button className="btn" type="submit">로그인</button>
      <div className="err">{err}</div>
    </form>
  )
}

export default function Phone() {
  const [uid, setUid] = useState(undefined) // undefined = checking, null = show login
  const [todos, setTodos] = useState([])
  const [events, setEvents] = useState([])
  const [weather, setWeather] = useState(null)
  const [now, setNow] = useState(new Date())
  const [talk, setTalk] = useState(null) // { you, bot }
  const [status, setStatus] = useState('') // '' = idle, 'listening' | 'busy'
  const [msg, setMsg] = useState('')
  const [text, setText] = useState('')
  const history = useRef([])
  const audio = useRef(null)
  const busy = useRef(false) // set synchronously, so a second tap can't slip in before a re-render

  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id) }, [])
  useEffect(() => onUser(setUid, () => setUid(null), { anonymous: false }), [])
  const today = ymd(now)
  const todayTodos = todos.filter((t) => ymd(new Date(t.createdAt)) === today)
  useEffect(() => (uid ? watchTodos(uid, setTodos, () => {}) : undefined), [uid])
  useEffect(() => (uid ? watchEvents(uid, today, setEvents, () => {}) : undefined), [uid, today])
  useEffect(() => {
    const load = () => fetchWeather().then(setWeather, () => {})
    load()
    const id = setInterval(load, 30 * 60 * 1000)
    return () => clearInterval(id)
  }, [])

  const play = (url) => new Promise((done) => {
    const a = audio.current
    const end = () => { URL.revokeObjectURL(url); done() }
    a.onended = end
    a.onerror = end
    a.src = url
    a.play().catch(end)
  })

  // One path for mic and typed text. Sentences are voiced as they arrive; playback stays in order.
  const go = async (input) => {
    audio.current ??= new Audio()
    setStatus('busy')
    setMsg('')
    setTalk({ you: input, bot: '' })
    const n = new Date()
    let bot = ''
    let tail = Promise.resolve()
    const say = (s) => {
      bot += (bot ? ' ' : '') + stripCues(s)
      setTalk({ you: input, bot })
      const p = voice(s, { token: idToken })
      tail = tail.then(async () => { const u = await p; if (u) await play(u) })
    }
    try {
      const r = route(input, n)
      if (r.kind === 'chat') {
        const ctx = chatContext(n, events, todayTodos, weather)
        for await (const s of chat(history.current, input, ctx, { token: idToken })) say(s)
        history.current = [...history.current, { role: 'user', content: input }, { role: 'assistant', content: bot }].slice(-12)
      } else say(await act(r, uid, n, todayTodos))
    } catch (e) {
      say(`[calm] 처리하지 못했어요 (${e.code ?? e.message}).`)
    }
    await tail
    setStatus('')
    busy.current = false
  }
  // false when ignored (empty, or another interaction is running)
  const run = (input) => {
    input = input.trim()
    if (!input || !uid || busy.current) return false
    busy.current = true
    go(input)
    return true
  }

  const mic = async () => {
    if (busy.current) return
    busy.current = true
    audio.current ??= new Audio() // created inside the tap so the phone lets it play later
    setMsg('')
    setStatus('listening')
    let heard = ''
    try { heard = await listenOnce() } catch { setMsg(MIC_FAIL) }
    setStatus('')
    if (heard.trim()) go(heard.trim())
    else busy.current = false
  }

  if (uid === undefined) return <div className="phone" />
  if (uid === null) return <Login />

  const Wx = weather ? icon(weather.code) : Cloud
  const label = status === 'listening' ? '듣고 있어요' : status === 'busy' ? '생각 중…' : msg || '눌러서 말해 주세요'
  return (
    <div className="phone">
      <div className="top">
        <div>
          <div className="word">CRONOS</div>
          <div className="time">{pad(now.getHours())}:{pad(now.getMinutes())}</div>
          <div className="date">{now.getMonth() + 1}월 {now.getDate()}일 {DAYS[now.getDay()]}요일</div>
        </div>
        <div className="wx">
          <Wx size={22} strokeWidth={1.6} />
          <b>{weather ? `${weather.temp}°` : '—'}</b>
          {CITY} {weather ? describe(weather.code).label : ''}
        </div>
      </div>
      <div className="card">
        <h2>오늘의 일정</h2>
        {events.length ? events.map((e) => <div className="row" key={e.id}><span className="t">{e.time}</span>{e.title}</div>)
          : <div className="row empty">일정이 없어요</div>}
        <div className="split" />
        <h2>할 일</h2>
        {todayTodos.length ? todayTodos.map((t) => (
          <div className={`row${t.done ? ' done' : ''}`} key={t.id}><span className={`box${t.done ? ' on' : ''}`} />{t.text}</div>
        )) : <div className="row empty">할 일이 없어요</div>}
      </div>
      <div className="talk">
        {talk && <><div className="you">나 · {talk.you}</div><div className="bot">{talk.bot}</div></>}
      </div>
      <div className="dock">
        <div className={`status${status === 'listening' ? ' on' : ''}`}>{label}</div>
        <button className={`mic${status === 'listening' ? ' on' : ''}`} onClick={mic} aria-label="말하기">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4" /></svg>
        </button>
        <div className="chips">
          {[['오늘 일정', '오늘 일정 알려줘'], ['할 일', '오늘 할 일 알려줘'], ['날씨', '오늘 날씨 알려줘']].map(([l, q]) => (
            <button key={l} disabled={!!status} onClick={() => { audio.current ??= new Audio(); run(q) }}>{l}</button>
          ))}
        </div>
        <input className="type" disabled={!!status} placeholder="글로 쓰기…" value={text} enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { audio.current ??= new Audio(); if (run(text)) setText('') } }} />
      </div>
    </div>
  )
}
