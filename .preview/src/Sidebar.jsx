// The column next to the main menu: what it shows depends on the selected menu (홈·일정·작업·파일·미디어·설정)
import { useEffect, useState } from 'react'
import { X, SkipBack, SkipForward, Play, Pause, FolderOpen, FileText, RefreshCw, Mic } from 'lucide-react'
import { toggleTodo, removeTodo, removeEvent, watchEventsRange } from './firebase.js'
import { dateLabel } from './commands.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAYS_AHEAD = 7
// service and artist under a track title, without repeating the title or each other ("넷플릭스 / 넷플릭스")
export const mediaMeta = (m) => [m.service, m.artist].filter((x, i, a) => x && x !== m.title && a.indexOf(x) === i)
const Count = ({ n }) => <span className="count num">{n}</span>
const desktopOnly = <p className="empty">데스크탑 앱(npm run app)에서만 쓸 수 있어요.</p>

function relTime(t) {
  const min = Math.round((Date.now() - t) / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  if (min < 60 * 24) return `${Math.round(min / 60)}시간 전`
  return `${Math.round(min / 60 / 24)}일 전`
}

// An empty list invites the user to act: the example is a real command they can run with one click
function Say({ text, onSay }) {
  return <button className="say" onClick={() => onSay?.(text)}><Mic size={14} aria-hidden />“{text}”</button>
}

const minutesOf = (t) => +t.slice(0, 2) * 60 + +t.slice(3)

// One day's events as a timeline: past ones fade, the next one lights up, and a brass "지금" hand sits
// between them (only for today — other days have no "now")
function Timeline({ evs, now, isToday, uid, onError }) {
  const cur = now.getHours() * 60 + now.getMinutes()
  const next = isToday ? evs.findIndex((e) => minutesOf(e.time) > cur) : -1
  const nowAt = !isToday ? -1 : next === -1 ? evs.length : next
  const rows = []
  evs.forEach((ev, i) => {
    if (i === nowAt) rows.push(<NowHand key="now" now={now} />)
    const when = !isToday ? 'future' : i === next ? 'next' : next === -1 || i < next ? 'past' : 'future'
    rows.push(<EventRow key={ev.id} ev={ev} when={when} uid={uid} onError={onError} />)
  })
  if (nowAt === evs.length) rows.push(<NowHand key="now" now={now} />)
  return rows
}

const NowHand = ({ now }) => (
  <li className="now-hand" aria-label="지금"><span className="num">{pad(now.getHours())}:{pad(now.getMinutes())}</span><i /></li>
)

// ── shared rows ──
function EventRow({ ev, when = 'future', uid, onError }) {
  return (
    <li className={`ev ev--${when}`}>
      <span className="num">{ev.time}</span>
      <span>{ev.title}</span>
      <button className="del" aria-label={`${ev.title} 일정 삭제`} onClick={() => removeEvent(uid, ev.id).catch(onError)}><X size={16} /></button>
    </li>
  )
}

function TodoRow({ t, uid, onError }) {
  return (
    <li>
      <label>
        <input type="checkbox" checked={t.done} onChange={() => toggleTodo(uid, t).catch(onError)} />
        <span>{t.text}</span>
      </label>
      <button className="del" aria-label={`${t.text} 삭제`} onClick={() => removeTodo(uid, t.id).catch(onError)}><X size={16} /></button>
    </li>
  )
}

// ── 홈: today at a glance ──
function Home({ uid, events, todos, onError, now, onSay }) {
  return (
    <>
      <section className="panel">
        <h2 className="panel-head">오늘의 주요 일정</h2>
        {events === null ? <p className="empty">불러오는 중…</p> : !events.length && <div className="empty">오늘 등록된 일정이 없어요.<Say text="오후 3시에 팀 회의 일정 추가해줘" onSay={onSay} /></div>}
        <ul className="schedule">{events?.length > 0 && <Timeline evs={events} now={now} isToday uid={uid} onError={onError} />}</ul>
      </section>
      <section className="panel">
        <h2 className="panel-head">할 일 목록</h2>
        {todos === null ? <p className="empty">불러오는 중…</p> : !todos.length && <div className="empty">할 일이 없어요.<Say text="장보기 할 일 추가해줘" onSay={onSay} /></div>}
        <ul className="todo">{todos?.map((t) => <TodoRow key={t.id} t={t} uid={uid} onError={onError} />)}</ul>
      </section>
    </>
  )
}

// ── 일정: the coming week, grouped by day ──
function Schedule({ uid, now, onError, onSay }) {
  const [list, setList] = useState(null)
  const from = ymd(now)
  const until = new Date(now)
  until.setDate(until.getDate() + DAYS_AHEAD - 1)
  const to = ymd(until)
  useEffect(() => (uid ? watchEventsRange(uid, from, to, setList, onError) : undefined), [uid, from, to, onError])

  const days = Object.entries(Object.groupBy(list ?? [], (ev) => ev.date))
  return (
    <section className="panel">
      <h2 className="panel-head">앞으로 {DAYS_AHEAD}일 일정 {list?.length > 0 && <Count n={list.length} />}</h2>
      {list === null ? <p className="empty">불러오는 중…</p> : !list.length && <div className="empty">일주일 안에 잡힌 일정이 없어요.<Say text="금요일 오후 2시에 기획 회의 일정 추가해줘" onSay={onSay} /></div>}
      <ul className="schedule">
        {days.map(([date, evs]) => [
          <li key={date} className="day">{dateLabel(date, now)}{['오늘', '내일', '모레'].includes(dateLabel(date, now)) && <span>{+date.slice(5, 7)}월 {+date.slice(8)}일</span>}</li>,
          <Timeline key={date + '-t'} evs={evs} now={now} isToday={date === from} uid={uid} onError={onError} />,
        ])}
      </ul>
    </section>
  )
}

// ── 작업: open vs done ──
function Tasks({ uid, todos, onError, onSay }) {
  const open = todos?.filter((t) => !t.done) ?? []
  const done = todos?.filter((t) => t.done) ?? []
  const clearDone = () => Promise.all(done.map((t) => removeTodo(uid, t.id))).catch(onError)
  return (
    <>
      <section className="panel">
        <h2 className="panel-head">남은 할 일 <Count n={open.length} /></h2>
        {todos?.length > 0 && (
          <div className="progress" role="progressbar" aria-label="완료한 비율" aria-valuemin={0} aria-valuemax={todos.length} aria-valuenow={done.length}>
            <span className="progress-track"><i style={{ width: `${(100 * done.length) / todos.length}%` }} /></span>
            <span className="num">{done.length}/{todos.length} 완료</span>
          </div>
        )}
        {todos === null ? <p className="empty">불러오는 중…</p> : !open.length && <div className="empty">남은 할 일이 없어요.<Say text="장보기 할 일 추가해줘" onSay={onSay} /></div>}
        <ul className="todo">{open.map((t) => <TodoRow key={t.id} t={t} uid={uid} onError={onError} />)}</ul>
      </section>
      <section className="panel">
        <h2 className="panel-head panel-head--row">
          <span>완료한 일 <Count n={done.length} /></span>
          {done.length > 0 && <button className="text-btn" onClick={clearDone}>모두 지우기</button>}
        </h2>
        {todos !== null && !done.length && <p className="empty">아직 완료한 일이 없어요.</p>}
        <ul className="todo">{done.map((t) => <TodoRow key={t.id} t={t} uid={uid} onError={onError} />)}</ul>
      </section>
    </>
  )
}

// ── 파일: quick folders + recently changed files ──
const FOLDERS = ['바탕화면', '문서', '다운로드', '사진', '음악', '동영상']

function Files() {
  const [recent, setRecent] = useState(null)
  const [error, setError] = useState(null)
  const load = () => window.cronos?.recent().then(setRecent, (e) => setError(e.message))
  useEffect(() => { load() }, [])
  const open = (p) => p.then((r) => setError(r.ok ? null : `열지 못했어요: ${r.error ?? '찾을 수 없음'}`))

  if (!window.cronos) return <section className="panel">{desktopOnly}</section>
  return (
    <>
      <section className="panel panel--fit">
        <h2 className="panel-head">폴더</h2>
        <div className="tile-grid">
          {FOLDERS.map((f) => (
            <button key={f} className="tile" onClick={() => open(window.cronos.open(f, 'folder'))}><FolderOpen size={18} aria-hidden />{f}</button>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2 className="panel-head panel-head--row">
          최근 수정한 파일
          <button className="text-btn" aria-label="새로 고침" onClick={load}><RefreshCw size={14} /></button>
        </h2>
        {error && <p className="voice-error">{error}</p>}
        {recent === null ? <p className="empty">찾는 중…</p> : !recent.length && <p className="empty">최근 파일이 없어요.</p>}
        <ul className="files">
          {recent?.map((f) => (
            <li key={f.path}>
              <button onClick={() => open(window.cronos.openPath(f.path))} title={f.path}>
                <FileText size={16} aria-hidden />
                <span className="file-name">{f.name}</span>
                <small><span>{f.folder}</span><span>{relTime(f.t)}</span></small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

// ── 미디어: big now-playing card + streaming shortcuts ──
const SERVICES = [['유튜브', '유튜브'], ['유튜브 뮤직', '유튜브뮤직'], ['넷플릭스', '넷플릭스'], ['티빙', '티빙'], ['디즈니+', '디즈니플러스'],
  ['쿠팡플레이', '쿠팡플레이'], ['웨이브', '웨이브'], ['왓챠', '왓챠'], ['치지직', '치지직'], ['Spotify', '스포티파이웹']]

function Media({ media }) {
  if (!window.cronos) return <section className="panel">{desktopOnly}</section>
  return (
    <>
      <section className="panel panel--fit">
        <h2 className="panel-head">지금 재생 중</h2>
        {!media && <p className="empty">재생 중인 미디어가 없어요.<br />아래에서 서비스를 열어 재생해 보세요.</p>}
        {media && (
          <div className="now-playing">
            {/* some services (티빙, 넷플릭스…) send no artwork: show which service it is instead */}
            <div className="art">{media.thumb ? <img src={media.thumb} alt="" /> : <span className="art-label">{media.service}</span>}</div>
            <div className="track-title" title={media.title}>{media.title}</div>
            <div className="track-meta">{mediaMeta(media).map((t) => <span key={t}>{t}</span>)}</div>
            <div className="controls">
              <button className="icon-btn" aria-label="이전" disabled={!media.canPrev} onClick={() => window.cronos.media('prev')}><SkipBack size={20} /></button>
              <button className="icon-btn play" aria-label={media.playing ? '일시정지' : '재생'} disabled={!media.canToggle} onClick={() => window.cronos.media('toggle')}>
                {media.playing ? <Pause size={24} /> : <Play size={24} />}
              </button>
              <button className="icon-btn" aria-label="다음" disabled={!media.canNext} onClick={() => window.cronos.media('next')}><SkipForward size={20} /></button>
            </div>
          </div>
        )}
      </section>
      <section className="panel">
        <h2 className="panel-head">바로 열기</h2>
        <div className="tile-grid">
          {SERVICES.map(([label, name]) => <button key={name} className="tile" onClick={() => window.cronos.open(name)}>{label}</button>)}
        </div>
      </section>
    </>
  )
}

// ── 설정: switches that change the running app (saved by the main process) ──
const AWAKE = [['ac', '충전 중에만'], ['always', '항상'], ['off', '끄기']]

function Settings({ city }) {
  const [s, setS] = useState(null)
  useEffect(() => {
    window.cronos?.getSettings().then(setS)
    return window.cronos?.onSettings(setS)
  }, [])
  const set = (key, value) => window.cronos.setSetting(key, value).then(setS)

  if (!window.cronos) return <section className="panel">{desktopOnly}</section>
  if (!s) return <section className="panel"><p className="empty">불러오는 중…</p></section>
  return (
    <section className="panel">
      <h2 className="panel-head">설정</h2>
      <div className="settings">
        <label className="setting">
          <span>“크로노스” 음성 대기<small>끄면 불러도 대답하지 않아요</small></span>
          <input type="checkbox" role="switch" checked={s.listening} onChange={(e) => set('listening', e.target.checked)} />
        </label>
        <label className="setting">
          <span>Windows 시작 시 자동 실행<small>로그인하면 트레이에서 조용히 대기</small></span>
          <input type="checkbox" role="switch" checked={s.autostart} onChange={(e) => set('autostart', e.target.checked)} />
        </label>
        <div className="setting setting--col">
          <span id="awake-label">절전 막기<small>막으면 화면만 꺼지고 계속 들어요. 지금은 {s.onBattery ? '배터리' : '충전 중'}이에요.</small></span>
          <div className="segmented" role="radiogroup" aria-labelledby="awake-label">
            {AWAKE.map(([value, label]) => (
              <button key={value} role="radio" aria-checked={s.keepAwake === value} onClick={() => set('keepAwake', value)}>{label}</button>
            ))}
          </div>
        </div>
        <dl className="info">
          <dt>음성 인식</dt><dd>로컬 Whisper ({s.whisperModel})</dd>
          <dt>목소리</dt><dd>Fish Audio, {s.customVoice ? '지정한 목소리' : '기본 목소리'}</dd>
          <dt>날씨 지역</dt><dd>{city}</dd>
        </dl>
      </div>
    </section>
  )
}

const VIEWS = { 홈: Home, 일정: Schedule, 작업: Tasks, 파일: Files, 미디어: Media, 설정: Settings }

export default function Sidebar({ nav, ...props }) {
  const View = VIEWS[nav] ?? Home
  return <View {...props} />
}
