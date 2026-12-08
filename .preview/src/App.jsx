import { useEffect, useRef, useState } from 'react'
import {
  House, CalendarDays, SquareCheckBig, Folder, CirclePlay, Settings, Cloud, Sun, CloudSun, CloudFog, CloudRain, CloudSnow, CloudLightning,
  Mic, Send, Music, SkipBack, SkipForward, Play, Pause, Terminal, AppWindow, FileText, FolderOpen, Power,
} from 'lucide-react'
import { onUser, watchTodos, addTodo, watchEvents, addEvent } from './firebase.js'
import { parseTodo, parseEvent, parseOpen, parseClose, YES, NO, dateLabel } from './commands.js'
import { CITY, describe, fetchWeather, weatherReply } from './weather.js'
import Sidebar, { mediaMeta } from './Sidebar.jsx'

const USER = '나승호'
const NAV = [['홈', House], ['일정', CalendarDays], ['작업', SquareCheckBig], ['파일', Folder], ['미디어', CirclePlay], ['설정', Settings]]
const SUGGESTIONS = ['오늘 일정 알려줘', '할 일 알려줘', '날씨 어때?', '음악 틀어줘']
const gb = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(1))
// bits/s → [value, unit]
const speed = (bps) => (bps >= 1e9 ? [(bps / 1e9).toFixed(1), 'Gbps'] : bps >= 1e6 ? [(bps / 1e6).toFixed(1), 'Mbps'] : [Math.round(bps / 1e3), 'Kbps'])
// ring color: normal → warning at 80% → danger at 90%
const load = (pct) => (pct >= 90 ? 'var(--danger)' : pct >= 80 ? 'var(--warning)' : 'var(--lume)')
const STATUS = { idle: '말씀하세요', listening: '듣고 있어요', thinking: '생각 중…', speaking: '말하는 중…' }
const WAKE_REPLY = '네, 말씀하세요.'
const WEATHER_REFRESH_MS = 30 * 60 * 1000
// WMO code → icon: 0-1 sun, 2 partly cloudy, 3 cloudy, 45-48 fog, rain/drizzle/showers, snow, thunder
const weatherIcon = (c) =>
  c <= 1 ? Sun : c === 2 ? CloudSun : c === 3 ? Cloud : c <= 48 ? CloudFog
    : (c >= 71 && c <= 77) || c === 85 || c === 86 ? CloudSnow : c >= 95 ? CloudLightning : CloudRain
const ROMAN = [['XII', 0], ['III', 90], ['IX', 270]] // VI is the date window
const WEEKDAY = '일월화수목금토'
const NET_HISTORY = 40 // network sparkline: last 40 s
const WAVE_SPEED = [0.7, 1.1, 0.8, 1.3, 0.9, 1.05, 0.75, 1.2, 0.85] // uneven on purpose, reads as voice not a bell curve

const pad = (n) => String(n).padStart(2, '0')
const mmss = (s) => {
  s = Math.max(0, Math.floor(s))
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}` // movies run past an hour
}
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const minutesOf = (t) => +t.slice(0, 2) * 60 + +t.slice(3)
// 받침 있으면 '이에요', 없으면 '예요'
const ieyo = (w) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c <= 11171 && c % 28 ? '이에요' : '예요' }

function nextEvent(now, events) {
  const cur = now.getHours() * 60 + now.getMinutes()
  const ev = events.find((e) => minutesOf(e.time) > cur)
  if (!ev) return '오늘 남은 일정이 없어요.'
  const left = minutesOf(ev.time) - cur
  const h = Math.floor(left / 60), m = left % 60
  return `다음 일정은 ${ev.time} ${ev.title}${ieyo(ev.title)}. ${h ? `${h}시간 ` : ''}${m ? `${m}분 ` : ''}남았어요.`
}

const CONFIRM_MS = 20000 // how long "강제로 종료할까요?" waits for 응 / 아니

// Reply for a close attempt. A window that didn't close may hold unsaved work, so forcing needs a yes:
// we park the forced retry in `pending` and ask (listen: true keeps the mic open for the answer).
function closeReply(r, name, pending) {
  if (r.ok) return { text: `${r.name}, 종료했어요.`, log: [Power, `‘${r.name}’을(를) 종료했습니다.`] }
  if (r.notRunning) return { text: `실행 중인 ‘${name}’을(를) 찾지 못했어요.` }
  if (r.protected) return { text: `‘${r.name}’은(는) Windows나 CRONOS가 쓰는 프로그램이라 끌 수 없어요.` }
  if (r.stillRunning) {
    pending.current = { until: Date.now() + CONFIRM_MS, run: async () => closeReply(await window.cronos.close(name, true), name, pending) }
    return { text: `${r.name} 창이 닫히지 않았어요. 저장하지 않은 내용이 있을 수 있어요. 강제로 종료할까요?`, listen: true }
  }
  return { text: `‘${r.name}’을(를) 종료하지 못했어요 (${r.error}).` }
}

// Returns { text, log?, play?, stop?, listen? } — log is [Icon, message] for the activity panel. Add commands are
// checked first so "일정 추가해줘" isn't answered as a schedule lookup.
async function handle(cmd, { uid, now, events, todos, weather, pending, media }) {
  // an answer to "강제로 종료할까요?"; anything else drops the question
  const ask = pending.current
  pending.current = null
  if (ask && Date.now() < ask.until) {
    if (NO.test(cmd)) return { text: '알겠어요. 그대로 둘게요.' }
    if (YES.test(cmd)) return ask.run()
  }

  const todo = parseTodo(cmd)
  if (todo) {
    if (!todo.text) return { text: '어떤 할 일을 추가할까요? 예: “장보기 할 일 추가해줘”' }
    if (!uid) return { text: '아직 저장소에 연결되지 않았어요. 잠시 뒤 다시 말해 주세요.' }
    await addTodo(uid, todo.text)
    return { text: `‘${todo.text}’를 할 일에 추가했어요.`, log: [SquareCheckBig, `할 일 ‘${todo.text}’를 추가했습니다.`] }
  }
  const ev = parseEvent(cmd, now)
  if (ev) {
    if (!ev.title) return { text: '어떤 일정을 추가할까요? 예: “내일 오후 3시에 팀 회의 일정 추가해줘”' }
    if (!ev.time) return { text: `‘${ev.title}’ 일정을 몇 시로 넣을까요? 시간을 넣어 다시 말해 주세요. 예: “${dateLabel(ev.date, now)} 오후 3시에 ${ev.title} 일정 추가해줘”` }
    if (!uid) return { text: '아직 저장소에 연결되지 않았어요. 잠시 뒤 다시 말해 주세요.' }
    await addEvent(uid, ev.date, ev.time, ev.title)
    const when = `${dateLabel(ev.date, now)} ${ev.time}`
    return { text: `${when}에 ‘${ev.title}’ 일정을 추가했어요.`, log: [CalendarDays, `${when} ‘${ev.title}’ 일정을 추가했습니다.`] }
  }
  const action = mediaCommand(cmd) // before parseOpen: "음악 켜줘" means play, not "open the Music folder"
  if (action) return mediaReply(action, media)
  const open = parseOpen(cmd)
  if (open) {
    if (!window.cronos) return { text: '프로그램 실행은 데스크탑 앱(npm run app)에서만 할 수 있어요.' }
    const r = await window.cronos.open(open.name, open.want)
    if (r.error) return { text: `‘${r.name}’을(를) 열지 못했어요 (${r.error}).` }
    if (!r.ok) return { text: `‘${open.name}’에 맞는 걸 찾지 못했어요. 프로그램 ${r.apps}개, 파일·폴더 ${r.items}개 중에서 찾아봤어요.` }
    const [Icon, text] = {
      app: [AppWindow, `${r.name}, 실행할게요.`],
      site: [AppWindow, `${r.name}, 열게요.`],
      folder: [FolderOpen, `‘${r.name}’ 폴더를 열게요.`],
      file: [FileText, `‘${r.name}’ 파일을 열게요.`],
    }[r.kind]
    return { text, log: [Icon, `‘${r.name}’을(를) 열었습니다.`] }
  }
  const close = parseClose(cmd)
  if (close) {
    if (/음악|노래/.test(close.name)) return mediaReply('pause', media) // pause what's playing, don't kill the browser
    if (!window.cronos) return { text: '프로그램 종료는 데스크탑 앱(npm run app)에서만 할 수 있어요.' }
    return closeReply(await window.cronos.close(close.name, false), close.name, pending)
  }
  const text = reply(cmd, events, todos, weather)
  return text && { text, log: [Terminal, `“${cmd}”에 응답했습니다.`] }
}

// "다음 곡", "일시정지", "음악 틀어줘" → control whatever Windows reports as playing (YouTube, Spotify, …)
function mediaCommand(cmd) {
  if (/다음\s*(?:곡|노래|영상|화)/.test(cmd)) return 'next'
  if (/이전\s*(?:곡|노래|영상|화)/.test(cmd)) return 'prev'
  if (/일시\s*정지|멈춰/.test(cmd)) return 'pause'
  if (/(?:음악|노래)\s*(?:좀\s*)?(?:틀어|켜|재생)|다시\s*재생|계속\s*재생/.test(cmd)) return 'play'
  return null
}

function mediaReply(action, media) {
  if (!media) return { text: '지금 재생할 수 있는 미디어가 없어요. 유튜브나 음악 앱에서 먼저 틀어 주세요.' }
  const text = { next: '다음으로 넘길게요.', prev: '이전으로 돌아갈게요.', pause: `${media.title}, 일시정지할게요.`, play: `${media.title}, 재생할게요.` }[action]
  return { text, media: action, log: [Music, `${media.service} 미디어를 ${{ next: '다음으로 넘겼', prev: '이전으로 돌렸', pause: '일시정지했', play: '재생했' }[action]}습니다.`] }
}

// ponytail: keyword mock, replace with the real assistant API call
function reply(cmd, events, todos, weather) {
  if (cmd.includes('일정')) return !events.length ? '오늘 등록된 일정이 없어요.' : `오늘 일정은 ${events.length}개예요. ${events.map((e) => `${e.time} ${e.title}`).join(', ')}.`
  if (cmd.includes('할 일')) {
    const left = todos.filter((t) => !t.done).map((t) => t.text)
    return left.length ? `남은 할 일은 ${left.length}개예요. ${left.join(', ')}.` : '남은 할 일이 없어요.'
  }
  if (cmd.includes('날씨')) return weatherReply(weather)
  return null
}

// network download over the last NET_HISTORY seconds, scaled to its own peak
function Sparkline({ values }) {
  if (values.length < 2) return <svg className="spark" viewBox="0 0 100 20" aria-hidden />
  const max = Math.max(...values)
  const pts = values.map((v, i) => `${(100 * i) / (NET_HISTORY - 1)},${19 - (18 * v) / max}`).join(' ')
  return (
    <svg className="spark" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} />
    </svg>
  )
}

export default function App() {
  const [now, setNow] = useState(new Date())
  const [nav, setNav] = useState('홈')
  const [uid, setUid] = useState(null)
  const [dbError, setDbError] = useState(null)
  const [events, setEvents] = useState(null) // null = still loading
  const [todos, setTodos] = useState(null)
  const [state, setState] = useState('idle')
  const [input, setInput] = useState('')
  const [chat, setChat] = useState(null)
  const [voiceError, setVoiceError] = useState(null)
  const [voiceReady, setVoiceReady] = useState(false) // voice/listen.py is up and waiting for "크로노스"
  const [heard, setHeard] = useState(null) // last thing heard without the wake word
  const audio = useRef(null)
  const runRef = useRef(null)
  const pending = useRef(null) // a question waiting for 응/아니 (force-close confirmation)
  const [activity, setActivity] = useState([])
  const [media, setMedia] = useState(null) // Windows media session from voice/media.py, or null
  const [stats, setStats] = useState(null) // live CPU/RAM/SSD/network from electron/stats.js (desktop app only)
  const [weather, setWeather] = useState(null) // null = loading, false = failed

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const today = ymd(now)
  useEffect(() => onUser(setUid, setDbError), [])
  useEffect(() => (uid ? watchTodos(uid, setTodos, setDbError) : undefined), [uid])
  useEffect(() => (uid ? watchEvents(uid, today, setEvents, setDbError) : undefined), [uid, today]) // re-subscribes at midnight

  useEffect(() => {
    let retry
    const load = () => fetchWeather().then(setWeather, () => {
      setWeather((w) => w || false) // keep the last good value on a failed refresh
      clearTimeout(retry)
      retry = setTimeout(load, 60 * 1000) // right after boot/resume Wi-Fi may not be up yet
    })
    load()
    const id = setInterval(load, WEATHER_REFRESH_MS)
    window.addEventListener('online', load)
    return () => { clearInterval(id); clearTimeout(retry); window.removeEventListener('online', load) }
  }, [])

  const [netHistory, setNetHistory] = useState([])
  useEffect(() => window.cronos?.onStats((s) => {
    setStats(s)
    if (s.net) setNetHistory((h) => [...h, s.net.down].slice(-NET_HISTORY))
  }), [])

  // media.py sends a thumbnail only when the track changes, so keep the last one across updates
  useEffect(() => window.cronos?.onMedia(({ session }) =>
    setMedia((prev) => session && { ...session, thumb: 'thumb' in session ? session.thumb : prev?.thumb })), [])

  async function run(cmd) {
    cmd = cmd.trim()
    if (!cmd || state === 'thinking') return
    setInput('')
    setState('thinking')
    let res
    try {
      res = await handle(cmd, { uid, now: new Date(), events: events ?? [], todos: todos ?? [], weather, pending, media })
    } catch (e) {
      res = { text: `저장하지 못했어요 (${e.code ?? e.message}). 다시 말해 주세요.` }
    }
    const answer = res?.text ?? `아직 ‘${cmd}’는 처리할 수 없어요. 일정·할 일 추가나 조회, 프로그램·파일 실행, 날씨, 음악을 말해 보세요.`
    setChat({ you: cmd, bot: answer, at: new Date() })
    if (res?.media) window.cronos?.media(res.media)
    if (res?.log) {
      const t = new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
      setActivity((a) => [[res.log[0], res.log[1], t], ...a].slice(0, 4))
    }
    setState('idle')
    if (res?.listen && window.cronos) {
      window.cronos.voice('arm') // CRONOS asked a question: take the answer without "크로노스"
      speak(answer, 'listening')
    } else speak(answer)
  }
  runRef.current = run // voice events arrive later; they must call the run that sees fresh state

  // Fish Audio TTS via the Electron main process (window.cronos comes from electron/preload.cjs).
  // The listener is muted while CRONOS talks so it doesn't take its own voice as a command.
  // `after` is the state once speech ends: 'listening' after "네, 말씀하세요", else 'idle'.
  async function speak(text, after = 'idle') {
    if (!window.cronos) return setState(after)
    audio.current?.pause()
    window.cronos.voice('mute')
    const done = () => { window.cronos.voice('unmute'); setState((s) => (s === 'speaking' ? after : s)) }
    try {
      const url = URL.createObjectURL(new Blob([await window.cronos.speak(text)], { type: 'audio/mpeg' }))
      const a = (audio.current = new Audio(url))
      a.onended = a.onerror = () => { URL.revokeObjectURL(url); done() }
      setVoiceError(null)
      setState('speaking')
      await a.play()
    } catch (e) {
      setVoiceError(`목소리를 재생하지 못했어요: ${e.message}`)
      setState('speaking')
      done()
    }
  }

  // "크로노스" wake word + spoken commands from voice/listen.py (local Whisper)
  useEffect(() => { window.cronos?.voiceReady().then((r) => r && setVoiceReady(true)) }, [])
  useEffect(() => window.cronos?.onVoice((msg) => {
    if (msg.type === 'ready') { setVoiceReady(true); setVoiceError(null) } // (re)connected, e.g. after sleep
    else if (msg.type === 'wake') { setVoiceError(null); setHeard(null); speak(WAKE_REPLY, 'listening') }
    else if (msg.type === 'command') { setHeard(null); runRef.current(msg.text) }
    else if (msg.type === 'heard') setHeard(msg.text)
    else if (msg.type === 'timeout') setState((s) => (s === 'listening' ? 'idle' : s))
    else if (msg.type === 'error') { setVoiceReady(false); setVoiceError(msg.message) }
  }), []) // eslint-disable-line react-hooks/exhaustive-deps -- speak only touches refs/setters

  // Mic button = calling "크로노스" without saying it: listen for one command
  function toggleMic() {
    if (!window.cronos) return setVoiceError('음성 명령은 데스크탑 앱(npm run app)에서만 쓸 수 있어요.')
    if (state === 'listening') {
      window.cronos.voice('disarm')
      return setState('idle')
    }
    audio.current?.pause()
    window.cronos.voice('unmute')
    window.cronos.voice('arm')
    setVoiceError(null)
    setState('listening')
  }

  const WeatherIcon = weather ? weatherIcon(weather.code) : Cloud
  // seconds since midnight keep growing all day, so the bead's CSS transition never spins backwards at :00
  const daySec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  const secondDeg = daySec * 6, minuteDeg = (daySec / 10) % 360, hourDeg = (daySec / 120) % 360
  // Apps report position only now and then; while playing, count up from the last report (re-renders every second via `now`)
  const mediaPos = media ? Math.min(media.duration || Infinity, media.position + (media.playing ? (now - media.updatedAt) / 1000 : 0)) : 0

  return (
    <div className="app">
      {/* ───── Left ───── */}
      <aside className="col left">
        <nav className="nav" aria-label="주 메뉴">
          <svg className="mark" viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="16" r="14.5" />
            <line x1="16" y1="3" x2="16" y2="8" />
            <circle cx="16" cy="16" r="2" />
          </svg>
          {NAV.map(([label, Icon]) => (
            <button key={label} aria-current={nav === label ? 'page' : undefined} onClick={() => setNav(label)}>
              <Icon size={20} strokeWidth={1.6} aria-hidden />
              {label}
            </button>
          ))}
        </nav>

        <div className="side">
        <section className="clock" aria-label="시계와 날씨">
          <div>
            <div className="clock-time num">{pad(now.getHours())}<span className="colon">:</span>{pad(now.getMinutes())}</div>
            <div className="clock-date">{now.getMonth() + 1}월 {now.getDate()}일 {WEEKDAY[now.getDay()]}요일</div>
          </div>
          <div className="weather">
            <WeatherIcon size={22} strokeWidth={1.6} aria-hidden />
            <strong className="num">{weather ? `${weather.temp}°` : '—'}</strong>
            <span className="muted">{CITY} {weather ? describe(weather.code).label : weather === false ? '날씨를 못 불러왔어요' : '불러오는 중…'}</span>
          </div>
        </section>

        <div className="stack">
          {dbError && (
            <p className="error" role="alert">
              일정과 할 일을 저장소에 연결하지 못했어요 ({dbError.code ?? dbError.message}). Firebase 콘솔에서 익명 로그인과 Firestore가 켜져 있는지 확인하세요.
            </p>
          )}

          <Sidebar nav={nav} uid={uid} events={events} todos={todos} onError={setDbError} now={now} media={media} city={CITY} onSay={(t) => run(t)} />
        </div>
        </div>
      </aside>

      {/* ───── Center ───── */}
      <main className="center">
        <div className={`core core--${state}`}>
          {/* A real chronometer: hour and minute pointers and a lume bead for the seconds, read from the clock.
              The three inner rings only move to show what CRONOS is doing (listening / thinking / speaking). */}
          <svg viewBox="0 0 400 400" aria-hidden className="dial">
            <defs>
              <linearGradient id="tail" gradientUnits="userSpaceOnUse" x1="120" y1="21" x2="200" y2="4">
                <stop offset="0%" stopColor="#8fd0ff" stopOpacity="0" />
                <stop offset="100%" stopColor="#8fd0ff" stopOpacity=".7" />
              </linearGradient>
              <radialGradient id="dial-face" cx="50%" cy="42%" r="62%">
                <stop offset="0%" stopColor="#132039" />
                <stop offset="100%" stopColor="#070B14" />
              </radialGradient>
            </defs>
            <circle cx="200" cy="200" r="196" className="dial-rim" />
            <circle cx="200" cy="200" r="146" fill="url(#dial-face)" className="dial-face" />
            {Array.from({ length: 60 }, (_, i) => (
              <line key={i} x1="200" x2="200" y1={i % 5 ? 18 : 12} y2="26" className={i % 5 ? 'tick' : 'tick tick--hour'} transform={`rotate(${i * 6} 200 200)`} />
            ))}
            {ROMAN.map(([n, deg]) => (
              <text key={n} className="numeral" x={200 + 156 * Math.sin((deg * Math.PI) / 180)} y={200 - 156 * Math.cos((deg * Math.PI) / 180)}
                textAnchor="middle" dominantBaseline="central">{n}</text>
            ))}
            <g className="ring ring-a"><circle cx="200" cy="200" r="132" strokeDasharray="1 7" /></g>
            <g className="ring ring-b"><circle cx="200" cy="200" r="120" strokeDasharray="180 197" /></g>
            <g className="ring ring-c"><circle cx="200" cy="200" r="108" strokeDasharray="40 30 4 30" /></g>
            <g className="hand hand--hour" style={{ transform: `rotate(${hourDeg}deg)` }}><path d="M200 9 L193 -3 H207 Z" /></g>
            <g className="hand hand--minute" style={{ transform: `rotate(${minuteDeg}deg)` }}><line x1="200" x2="200" y1="2" y2="34" /></g>
            <g className="date-window" transform="translate(200 352)">
              <rect x="-27" y="-12" width="54" height="24" rx="3" />
              <text className="date-day" x="-9" y="1" textAnchor="middle" dominantBaseline="central">{now.getDate()}</text>
              <text className="date-week" x="13" y="1" textAnchor="middle" dominantBaseline="central">{WEEKDAY[now.getDay()]}</text>
            </g>
            <g className="hand hand--second" style={{ transform: `rotate(${secondDeg}deg)` }}>
              <path className="tail" d="M120.3 20.9 A196 196 0 0 1 200 4" stroke="url(#tail)" />
              <circle cx="200" cy="4" r="3.2" />
            </g>
          </svg>
          <div className="core-glow" />
          <div className="core-center">
            <div className="wave" aria-hidden>
              {WAVE_SPEED.map((d, i) => <span key={i} style={{ '--d': `${d}s` }} />)}
            </div>
            <h1 className="core-title">CRONOS</h1>
            <p className="core-status" role="status">{state === 'idle' && voiceReady ? '“크로노스”라고 불러 주세요' : STATUS[state]}</p>
          </div>
        </div>

        <div className="command">
          <form onSubmit={(e) => { e.preventDefault(); run(input) }}>
            <button type="button" className="icon-btn mic" aria-pressed={state === 'listening'} aria-label="음성 입력" onClick={toggleMic}>
              <Mic size={22} />
            </button>
            <label htmlFor="cmd" className="sr-only">명령 입력</label>
            <input id="cmd" value={input} onChange={(e) => setInput(e.target.value)} placeholder={heard ? `들림: ${heard}` : '명령을 입력하거나, 음성으로 말해보세요…'} autoComplete="off" />
            <button type="submit" className="icon-btn" aria-label="보내기" disabled={!input.trim() || state === 'thinking'}>
              <Send size={20} />
            </button>
          </form>
          <div className="chips" role="group" aria-label="추천 명령어">
            {SUGGESTIONS.map((s) => <button key={s} onClick={() => run(s)}>{s}</button>)}
          </div>
        </div>
      </main>

      {/* ───── Right ───── */}
      <aside className="col right">
        <section className="panel panel--lead" aria-label="CRONOS 응답">
          <span className="online">연결됨</span>
          <div className="bubble" aria-live="polite">
            {chat ? (
              <>
                <p className="you">
                  나 (<time className="num" dateTime={chat.at.toISOString()}>{chat.at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}</time>): {chat.you}
                </p>
                <p>{chat.bot}</p>
              </>
            ) : (
              <>
                <p>안녕하세요, {USER}님.</p>
                <p>{nextEvent(now, events ?? [])}</p>
              </>
            )}
          </div>
          {voiceError && <p className="voice-error" role="alert">{voiceError}</p>}
        </section>

        <section className="panel">
          <h2 className="panel-head">최근 활동</h2>
          {!activity.length && <p className="empty">명령을 실행하면 여기에 차례로 기록돼요.</p>}
          <ul className="activity">
            {activity.map(([Icon, text, t], i) => (
              <li key={text + i}><Icon size={18} aria-hidden /><span>{text}</span><time>{t}</time></li>
            ))}
          </ul>
        </section>

        <section className="panel" aria-label="지금 재생 중">
          <h2 className="panel-head">지금 재생 중</h2>
          {!media && <p className="empty">재생 중인 미디어가 없어요.<br />유튜브·넷플릭스·티빙·음악 앱에서 재생하면 여기에 떠요.</p>}
          {media && (
            <>
              <div className="player">
                <div className="cover">{media.thumb ? <img src={media.thumb} alt="" /> : <Music size={26} aria-hidden />}</div>
                <div className="track">
                  <div className="track-title" title={media.title}>{media.title}</div>
                  <div className="track-meta">{mediaMeta(media).map((t) => <span key={t}>{t}</span>)}</div>
                </div>
              </div>
              <div className="controls">
                <button className="icon-btn" aria-label="이전" disabled={!media.canPrev} onClick={() => window.cronos.media('prev')}><SkipBack size={20} /></button>
                <button className="icon-btn play" aria-label={media.playing ? '일시정지' : '재생'} disabled={!media.canToggle} onClick={() => window.cronos.media('toggle')}>
                  {media.playing ? <Pause size={24} /> : <Play size={24} />}
                </button>
                <button className="icon-btn" aria-label="다음" disabled={!media.canNext} onClick={() => window.cronos.media('next')}><SkipForward size={20} /></button>
              </div>
              {media.duration > 0 && (
                <div className="seek num">
                  <span>{mmss(mediaPos)}</span>
                  <input type="range" min="0" max={media.duration} step="1" value={mediaPos} disabled={!media.canSeek} aria-label="재생 위치"
                    style={{ '--p': `${(100 * mediaPos) / media.duration}%` }}
                    onChange={(e) => {
                      const v = +e.target.value
                      window.cronos.media(`seek ${v}`)
                      setMedia((m) => ({ ...m, position: v, updatedAt: Date.now() })) // move the knob now, the app confirms later
                    }} />
                  <span>{mmss(media.duration)}</span>
                </div>
              )}
            </>
          )}
        </section>

        <section className="panel stats" aria-label="시스템 상태">
          {[
            ['CPU', stats?.cpu, stats && `CPU 사용률 ${stats.cpu}%`],
            ['RAM', stats?.ram, stats && `메모리 ${gb(stats.ramUsed)}GB / ${gb(stats.ramTotal)}GB 사용`],
            ['SSD', stats?.disk, stats && `${stats.drive} 드라이브 ${gb(stats.diskFree)}GB 남음 (전체 ${gb(stats.diskTotal)}GB)`],
          ].map(([label, pct, detail]) => (
            <div key={label} className="meter" title={detail ?? '측정 중…'}>
              <div className="meter-head"><span>{label}</span><b className="num">{pct != null ? `${pct}%` : '—'}</b></div>
              <div className="meter-bar meter-bar--ticks" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0}>
                <i style={{ width: `${pct ?? 0}%`, background: load(pct ?? 0) }} />
              </div>
            </div>
          ))}
          <div className="meter" title={stats?.net ? `받기 ${speed(stats.net.down).join(' ')}, 보내기 ${speed(stats.net.up).join(' ')}` : '측정 중…'}>
            <div className="meter-head"><span>네트워크</span><b className="num">{stats?.net ? <>↓ {speed(stats.net.down).join(' ')}</> : '—'}</b></div>
            <Sparkline values={netHistory} />
            <div className="meter-sub num">{stats?.net && <>↑ {speed(stats.net.up).join(' ')}</>}</div>
          </div>
        </section>
      </aside>
    </div>
  )
}
