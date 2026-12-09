// The ☰ menu: the desktop sidebar on a phone — an icon rail (홈·일정·작업·파일·미디어·설정) and the page beside it
import { useEffect, useState } from 'react'
import { House, CalendarDays, SquareCheckBig, FolderOpen, CirclePlay, Settings, X, FileText, Image, Music, Film, SkipBack, SkipForward, Play, Pause } from 'lucide-react'
import { toggleTodo, removeTodo, removeEvent, watchEventsRange, watchMedia, currentEmail } from '../src/firebase.js'
import { dateLabel } from '../src/commands.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAYS = ['일', '월', '화', '수', '목', '금', '토']
const DAYS_AHEAD = 7
// service and artist under a title, without repeats (same rule as the desktop's Sidebar)
const mediaMeta = (m) => [m.service, m.artist].filter((x, i, a) => x && x !== m.title && a.indexOf(x) === i)
const relTime = (t) => {
  const min = Math.round((Date.now() - t) / 60000)
  return min < 1 ? '방금' : min < 60 ? `${min}분 전` : min < 60 * 24 ? `${Math.round(min / 60)}시간 전` : `${Math.round(min / 60 / 24)}일 전`
}
const Del = ({ label, onClick }) => <button className="del" aria-label={label} onClick={onClick}><X size={15} /></button>

function EventRow({ ev, uid }) {
  return <div className="row"><span className="t">{ev.time}</span>{ev.title}<Del label={`${ev.title} 일정 삭제`} onClick={() => removeEvent(uid, ev.id)} /></div>
}
function TodoRow({ t, uid }) {
  return (
    <div className={`row${t.done ? ' done' : ''}`}>
      <button className={`box${t.done ? ' on' : ''}`} aria-label={`${t.text} ${t.done ? '완료 취소' : '완료'}`} onClick={() => toggleTodo(uid, t)} />
      {t.text}<Del label={`${t.text} 삭제`} onClick={() => removeTodo(uid, t.id)} />
    </div>
  )
}

function Home({ uid, now, weather, Wx, city, describe, events, todos }) {
  return (
    <>
      <div className="clock">{pad(now.getHours())}:{pad(now.getMinutes())}</div>
      <div className="date">{now.getMonth() + 1}월 {now.getDate()}일 {DAYS[now.getDay()]}요일</div>
      <div className="wx"><Wx size={24} strokeWidth={1.6} /><b>{weather ? `${weather.temp}°` : '—'}</b>{city} {weather ? describe(weather.code).label : ''}</div>
      <hr />
      <h2>오늘의 일정</h2>
      {events.length ? events.map((ev) => <EventRow key={ev.id} ev={ev} uid={uid} />) : <div className="row empty">오늘 등록된 일정이 없어요.</div>}
      <hr />
      <h2>할 일 목록</h2>
      {todos.length ? todos.map((t) => <TodoRow key={t.id} t={t} uid={uid} />) : <div className="row empty">할 일이 없어요.</div>}
    </>
  )
}

function Schedule({ uid, now }) {
  const [list, setList] = useState(null)
  const from = ymd(now)
  const until = new Date(now)
  until.setDate(until.getDate() + DAYS_AHEAD - 1)
  const to = ymd(until)
  useEffect(() => watchEventsRange(uid, from, to, setList, () => setList([])), [uid, from, to])
  const days = Object.entries(Object.groupBy(list ?? [], (ev) => ev.date))
  return (
    <>
      <h2>앞으로 {DAYS_AHEAD}일 일정 {list?.length > 0 && <span className="n">{list.length}</span>}</h2>
      {list === null ? <div className="row empty">불러오는 중…</div> : !list.length && <div className="row empty">일주일 안에 잡힌 일정이 없어요.</div>}
      {days.map(([date, evs]) => (
        <div key={date}>
          <div className="day">{dateLabel(date, now)}{['오늘', '내일', '모레'].includes(dateLabel(date, now)) && ` ${+date.slice(5, 7)}월 ${+date.slice(8)}일`}</div>
          {evs.map((ev) => <EventRow key={ev.id} ev={ev} uid={uid} />)}
        </div>
      ))}
    </>
  )
}

function Tasks({ uid, todos }) {
  const open = todos.filter((t) => !t.done)
  const done = todos.filter((t) => t.done)
  return (
    <>
      <h2>남은 할 일 <span className="n">{open.length}</span></h2>
      {open.length ? open.map((t) => <TodoRow key={t.id} t={t} uid={uid} />) : <div className="row empty">남은 할 일이 없어요.</div>}
      <hr />
      <h2>완료한 일 {done.length > 0 && <button className="text-btn" onClick={() => done.forEach((t) => removeTodo(uid, t.id))}>모두 지우기</button>}</h2>
      {done.length ? done.map((t) => <TodoRow key={t.id} t={t} uid={uid} />) : <div className="row empty">아직 완료한 일이 없어요.</div>}
    </>
  )
}

// Files from the phone: the web can't browse folders, so the Android picker hands over one file and we show it here.
// The recent list keeps only names and times (the files themselves stay on the phone).
const RECENT_KEY = 'cronos-recent-files'
const kindOf = (type) => (type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio'
  : type === 'application/pdf' ? 'pdf' : type.startsWith('text/') ? 'text' : 'other')
const KIND_ICON = { image: Image, video: Film, audio: Music }

function Files() {
  const [file, setFile] = useState(null) // { name, kind, url, text }
  const [recent, setRecent] = useState(() => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'))
  useEffect(() => () => file?.url && URL.revokeObjectURL(file.url), [file])
  const pick = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const kind = kindOf(f.type)
    setFile({ name: f.name, kind, url: kind === 'text' ? null : URL.createObjectURL(f), text: kind === 'text' ? (await f.text()).slice(0, 20000) : null })
    const next = [{ name: f.name, kind, t: Date.now() }, ...recent.filter((r) => r.name !== f.name)].slice(0, 10)
    setRecent(next)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  }
  return (
    <>
      <label className="btn">＋ 폰에서 파일 열기<input type="file" hidden onChange={pick} /></label>
      {file && (
        <div className="viewer">
          <div className="viewer-name">{file.name}</div>
          {file.kind === 'image' && <img src={file.url} alt={file.name} />}
          {file.kind === 'video' && <video src={file.url} controls playsInline />}
          {file.kind === 'audio' && <audio src={file.url} controls />}
          {file.kind === 'text' && <pre>{file.text}</pre>}
          {(file.kind === 'pdf' || file.kind === 'other') && <a className="text-btn" href={file.url} target="_blank" rel="noreferrer">다른 앱으로 열기</a>}
        </div>
      )}
      <hr />
      <h2>최근 연 파일</h2>
      {recent.length ? recent.map((r) => {
        const Icon = KIND_ICON[r.kind] ?? FileText
        return <div className="file" key={r.name}><Icon size={16} />{r.name}<small>{relTime(r.t)}</small></div>
      }) : <div className="row empty">아직 연 파일이 없어요.</div>}
      <p className="note">폰 파일 선택 창에서 고른 파일만 열 수 있어요. 다시 보려면 한 번 더 골라 주세요.</p>
    </>
  )
}

// 미디어: what the laptop CRONOS is playing (it writes users/{uid}/state/media) + shortcuts that open the phone's apps
const SERVICES = [['유튜브', 'https://www.youtube.com'], ['유튜브 뮤직', 'https://music.youtube.com'], ['넷플릭스', 'https://www.netflix.com'],
  ['티빙', 'https://www.tving.com'], ['디즈니+', 'https://www.disneyplus.com'], ['쿠팡플레이', 'https://www.coupangplay.com'],
  ['웨이브', 'https://www.wavve.com'], ['Spotify', 'https://open.spotify.com']]

// 지금 재생 중 — used by the 미디어 page and the right-hand (사람) menu, like the desktop's right panel.
// Inside the Android app it's the phone's own media (the app pushes window.__cronosMedia); in a plain browser,
// where Android won't share that, it falls back to what the laptop CRONOS is playing.
const android = globalThis.CronosAndroid
const parse = (s) => { try { return JSON.parse(s) } catch { return { access: false } } }

function PhoneNowPlaying() {
  const [state, setState] = useState(() => parse(android.nowPlaying()))
  useEffect(() => {
    window.__cronosMedia = setState
    return () => { window.__cronosMedia = null }
  }, [])
  const m = state.session
  return (
    <>
      <h2>지금 재생 중</h2>
      {!state.access ? (
        <>
          <div className="row empty">폰에서 재생 중인 미디어를 보려면 CRONOS에 ‘알림 접근’을 허용해 주세요.</div>
          <button className="btn small" onClick={() => android.openMediaAccess()}>알림 접근 허용하러 가기</button>
        </>
      ) : !m ? <div className="row empty">폰에서 재생 중인 미디어가 없어요.</div> : (
        <div className="np">
          <div className="art">{m.thumb ? <img src={m.thumb} alt="" /> : <span>{m.service}</span>}</div>
          <div className="np-text">
            <b>{m.title}</b>
            <small>{[...mediaMeta(m), m.playing ? '재생 중' : '일시정지'].join(' · ')}</small>
            <div className="controls">
              <button aria-label="이전" onClick={() => android.media('prev')}><SkipBack size={18} /></button>
              <button aria-label={m.playing ? '일시정지' : '재생'} onClick={() => android.media('toggle')}>{m.playing ? <Pause size={20} /> : <Play size={20} />}</button>
              <button aria-label="다음" onClick={() => android.media('next')}><SkipForward size={18} /></button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function LaptopNowPlaying({ uid }) {
  const [state, setState] = useState(undefined)
  useEffect(() => watchMedia(uid, setState, () => setState(null)), [uid])
  const m = state?.session
  return (
    <>
      <h2>지금 재생 중 (노트북)</h2>
      {state === undefined ? <div className="row empty">불러오는 중…</div> : !m ? <div className="row empty">노트북에서 재생 중인 미디어가 없어요.</div> : (
        <div className="np">
          <div className="art">{m.thumb ? <img src={m.thumb} alt="" /> : <span>{m.service}</span>}</div>
          <div>
            <b>{m.title}</b>
            <small>{[...mediaMeta(m), m.playing ? '재생 중' : '일시정지'].join(' · ')} · {relTime(state.at)}</small>
          </div>
        </div>
      )}
      <p className="note">폰 미디어는 CRONOS 앱에서 보여요. 이 화면은 노트북 CRONOS가 켜져 있을 때 바뀐 내용이에요.</p>
    </>
  )
}

export const NowPlaying = android ? PhoneNowPlaying : LaptopNowPlaying

function Media({ uid }) {
  return (
    <>
      <NowPlaying uid={uid} />
      <hr />
      <h2>바로 열기</h2>
      <div className="tiles">{SERVICES.map(([label, url]) => <a key={label} href={url} target="_blank" rel="noreferrer">{label}</a>)}</div>
    </>
  )
}

function Setup({ city }) {
  return (
    <>
      <h2>설정</h2>
      <div className="set">계정<small>연결됨 · {currentEmail() ?? '—'}<br />노트북과 같은 일정·할 일을 봐요</small></div>
      <div className="set">음성 인식<small>{android ? '안드로이드 음성 인식' : '폰 크롬 음성 인식'}</small></div>
      <div className="set">목소리<small>Fish Audio, 지정한 목소리</small></div>
      <div className="set">날씨 지역<small>{city}</small></div>
    </>
  )
}

const PAGES = [['홈', House, Home], ['일정', CalendarDays, Schedule], ['작업', SquareCheckBig, Tasks],
  ['파일', FolderOpen, Files], ['미디어', CirclePlay, Media], ['설정', Settings, Setup]]

export default function Menu({ open, onClose, ...props }) {
  const [page, setPage] = useState('홈')
  const View = PAGES.find(([name]) => name === page)[2]
  return (
    <aside className={`drawer l menu${open ? ' open' : ''}`} aria-hidden={!open}>
      <nav className="rail">
        {PAGES.map(([name, Icon]) => (
          <button key={name} aria-current={page === name ? 'page' : undefined} onClick={() => setPage(name)}><Icon size={22} strokeWidth={1.7} />{name}</button>
        ))}
      </nav>
      <div className="page">{open && <View {...props} />}</div>
      <button className="ib x" onClick={onClose} aria-label="닫기"><X size={20} /></button>
    </aside>
  )
}
