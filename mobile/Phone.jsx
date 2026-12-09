import { useEffect, useRef, useState } from 'react'
import { Sun, CloudSun, Cloud, CloudFog, CloudSnow, CloudLightning, CloudRain, Bot, MessagesSquare } from 'lucide-react'
import { dateLabel, isTask, askTask } from '../src/commands.js'
import { addEvent, addTodo, idToken, onUser, removeEvent, removeTodo, signInEmail, upcomingEvents, watchEvents, watchTodos } from '../src/firebase.js'
import { chatContext, stripCues } from '../src/persona.js'
import { CITY, describe, fetchWeather, reply } from '../src/weather.js'
import { chat, voice } from './api.js'
import { route } from './route.js'
import { listenOnce, wakeRest } from './voice.js'
import Menu, { NowPlaying } from './Menu.jsx'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAYS = ['일', '월', '화', '수', '목', '금', '토']
const ROMAN = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
const USER = '나승호'
const icon = (c) => (c <= 1 ? Sun : c === 2 ? CloudSun : c === 3 ? Cloud : c <= 48 ? CloudFog
  : (c >= 71 && c <= 77) || c === 85 || c === 86 ? CloudSnow : c >= 95 ? CloudLightning : CloudRain)
const MIC_FAIL = '마이크를 쓸 수 없어요. 글로 써 주세요.'
const NOT_FOUND_LOGIN = ['auth/wrong-password', 'auth/invalid-credential', 'auth/user-not-found']

// Adds/removes for add/remove routes; returns the confirmation or prompt line (spoken with a cue).
async function act(r, uid, now, todos) {
  if (r.kind === 'open') {
    const { name, want } = r.open
    const android = globalThis.CronosAndroid
    if (!android?.open) return '[calm] 앱과 파일 열기는 폰의 CRONOS 앱에서만 할 수 있어요.'
    if (want === 'folder') return '[calm] 폰에서는 폴더 열기는 아직 못 해요. 파일 이름으로 말해 주세요.'
    const o = JSON.parse(android.open(name, want ?? ''))
    if (o.ok) return o.kind === 'app' ? `[happy] ${o.name}, 열게요.` : `[happy] ‘${o.name}’ 파일을 열게요.`
    if (o.needFiles) return `[calm] ‘${name}’ 앱이 없어서 파일에서 찾아보려 했는데, 파일을 보려면 CRONOS에 ‘모든 파일 접근’을 허용해 주세요. 설정 화면을 열어 둘게요.`
    return `[calm] 폰에서 ‘${name}’에 맞는 ${want === 'file' ? '파일' : '앱이나 파일'}을 찾지 못했어요.`
  }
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
  // every launch starts in 비서 모드 (like the desktop); "대화 모드" or the button switches
  const [mode, setMode] = useState('assistant')
  const switchMode = (m) => { if (m === 'chat') history.current = []; setMode(m) } // a new 대화 모드 starts a fresh conversation
  const [msg, setMsg] = useState('')
  const [text, setText] = useState('')
  const [menu, setMenu] = useState('') // '' | 'left' (time, weather, lists) | 'right' (greeting, activity)
  const [activity, setActivity] = useState([])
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
      if (r.kind === 'mode') {
        switchMode(r.mode)
        say(`[happy] ${r.mode === 'chat' ? '대화' : '비서'} 모드로 바꿨어요.`)
      } else if (r.kind === 'chat' && mode === 'assistant') {
        // 비서 모드: the desktop's answers for 일정 / 할 일 / 날씨; anything else points to 대화 모드
        say(`[calm] ${reply(input, events, todayTodos, weather) ?? '비서 모드에서는 일정·할 일 추가나 조회, 날씨를 도와드려요. 이야기를 나누려면 ‘대화 모드’라고 말해 주세요.'}`)
      } else if (r.kind === 'chat') {
        const ctx = chatContext(n, events, todayTodos, weather)
        for await (const s of chat(history.current, input, ctx, { token: idToken })) say(s)
        history.current = [...history.current, { role: 'user', content: input }, { role: 'assistant', content: bot }].slice(-12)
      } else {
        const line = await act(r, uid, n, todayTodos)
        say(line)
        if (line.startsWith('[happy]')) setActivity((a) => [{ t: `${pad(n.getHours())}:${pad(n.getMinutes())}`, text: stripCues(line) }, ...a].slice(0, 20))
      }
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

  // App open and idle → the Android app listens for "크로노스" (it stops itself on a call, in the background, or when told)
  const android = globalThis.CronosAndroid
  useEffect(() => {
    if (!android?.wake || !uid) return
    const idle = status === ''
    android.wake(idle)
    window.__cronosWake = async (said) => {
      const rest = wakeRest(said) ?? ''
      if (rest) { if (!run(rest)) android.wake(true); return }
      if (busy.current) return android.wake(true)
      audio.current ??= new Audio()
      const u = await voice('[calm] 네?', { token: idToken }).catch(() => null)
      if (u) await play(u)
      mic()
    }
    // opened by "크로노스" while the app was closed: answer what was said once the page is ready
    window.__cronosCheckWake = () => { const w = android.takeWake?.(); if (w) window.__cronosWake(w) }
    if (idle) window.__cronosCheckWake()
    return () => { if (idle) android.wake(false) }
  }, [uid, status])

  if (uid === undefined) return <div className="phone" />
  if (uid === null) return <Login />

  const Wx = weather ? icon(weather.code) : Cloud
  const label = status === 'listening' ? '듣고 있어요' : status === 'busy' ? '생각 중…' : msg || '눌러서 말해 주세요'
  // seconds since midnight keep growing all day, so the hands' transition never spins backwards at :00 (same as the desktop)
  const daySec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  const hand = (deg) => ({ transform: `rotate(${deg}deg)` })
  const cur = now.getHours() * 60 + now.getMinutes()
  const left = events.filter((e) => Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3)) > cur).length
  const send = () => { audio.current ??= new Audio(); if (run(text)) setText('') }
  const X = <button className="ib x" onClick={() => setMenu('')} aria-label="닫기"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
  return (
    <div className="phone">
      <div className="bar">
        <button className="ib" onClick={() => setMenu('left')} aria-label="메뉴">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <button className="ib" onClick={() => setMenu('right')} aria-label="인사와 최근 활동">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
        </button>
      </div>

      {/* the desktop's chronometer; the inner rings speed up while listening / thinking */}
      <div className={`core${status ? ` core--${status}` : ''}`}>
        <svg viewBox="0 0 400 400" aria-hidden className="dial">
          <defs>
            <radialGradient id="dial-face" cx="50%" cy="42%" r="62%"><stop offset="0%" stopColor="#132039" /><stop offset="100%" stopColor="#070B14" /></radialGradient>
          </defs>
          <circle cx="200" cy="200" r="196" className="dial-rim" />
          <circle cx="200" cy="200" r="134" fill="url(#dial-face)" className="dial-face" />
          {Array.from({ length: 60 }, (_, i) => (
            <line key={i} x1="200" x2="200" y1={i % 5 ? 13 : 11} y2="21" className={i % 5 ? 'tick' : 'tick tick--five'} transform={`rotate(${i * 6} 200 200)`} />
          ))}
          {ROMAN.map((n, h) => (
            <text key={n} className="numeral" x={200 + 154 * Math.sin((h * Math.PI) / 6)} y={200 - 154 * Math.cos((h * Math.PI) / 6)} textAnchor="middle" dominantBaseline="central">{n}</text>
          ))}
          <g className="ring ring-a"><circle cx="200" cy="200" r="126" strokeDasharray="1 7" /></g>
          <g className="ring ring-b"><circle cx="200" cy="200" r="114" strokeDasharray="170 188" /></g>
          <g className="ring ring-c"><circle cx="200" cy="200" r="102" strokeDasharray="40 30 4 30" /></g>
        </svg>
        <svg viewBox="0 0 400 400" aria-hidden className="hands">
          <g className="hand hand--hour" style={hand((daySec / 120) % 360)}>
            <path d="M200 112 L206 124 L204.5 196 H195.5 L194 124 Z" />
            <path className="lume" d="M200 122 L202.6 128 L201.8 170 H198.2 L197.4 128 Z" />
          </g>
          <g className="hand hand--minute" style={hand((daySec / 10) % 360)}>
            <path d="M200 60 L203.6 70 L202.6 196 H197.4 L196.4 70 Z" />
            <path className="lume" d="M200 70 L201.6 76 L201.1 150 H198.9 L198.4 76 Z" />
          </g>
          <g className="hand hand--second" style={hand(daySec * 6)}>
            <line x1="200" y1="232" x2="200" y2="30" />
            <circle className="counter" cx="200" cy="238" r="5" />
            <circle className="bead" cx="200" cy="26" r="3.4" />
          </g>
          <circle className="pin" cx="200" cy="200" r="5" />
        </svg>
        <h1 className="core-title">CRONOS</h1>
      </div>
      <div className={`status${status ? ' on' : ''}`} role="status">{label}</div>

      <div className="talk">
        {talk && <><div className="you">나 · {talk.you}</div><div className="bot">{talk.bot}</div></>}
      </div>

      <div className="dock">
        <div className="cmd">
          <button className={`mic${status === 'listening' ? ' on' : ''}`} onClick={mic} aria-label="말하기">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4" /></svg>
          </button>
          <input disabled={!!status} placeholder="명령을 입력하거나, 음성으로 말해보세요…" value={text} enterKeyHint="send"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send() }} />
          <button className="send" disabled={!!status} onClick={send} aria-label="보내기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" /></svg>
          </button>
        </div>
        <div className="chips">
          {['오늘 일정 알려줘', '할 일 알려줘', '날씨 어때?'].map((q) => (
            <button key={q} disabled={!!status} onClick={() => { audio.current ??= new Audio(); run(q) }}>{q}</button>
          ))}
        </div>
      </div>

      {menu && <div className="shade" onClick={() => setMenu('')} />}
      <Menu open={menu === 'left'} onClose={() => setMenu('')} uid={uid} now={now} weather={weather} Wx={Wx} city={CITY} describe={describe} events={events} todos={todayTodos} />
      <aside className={`drawer r${menu === 'right' ? ' open' : ''}`} aria-hidden={menu !== 'right'}>
        {X}
        <div className="head">
          <div className="on">● 연결됨</div>
          <button type="button" className="mode-btn" onClick={() => switchMode(mode === 'chat' ? 'assistant' : 'chat')}>
            {mode === 'chat' ? <><MessagesSquare size={14} strokeWidth={1.8} aria-hidden />대화 모드</> : <><Bot size={14} strokeWidth={1.8} aria-hidden />비서 모드</>}
          </button>
        </div>
        <div className="hello">안녕하세요, {USER}님.<br />{left ? `오늘 남은 일정이 ${left}개예요.` : '오늘 남은 일정이 없어요.'}</div>
        <hr />
        <h2>최근 활동</h2>
        {activity.length ? activity.map((a, i) => <div className="row" key={i}><span className="t">{a.t}</span>{a.text}</div>)
          : <div className="row empty">아직 활동 기록이 없어요.</div>}
        <hr />
        {menu === 'right' && <NowPlaying uid={uid} />}
      </aside>
    </div>
  )
}
