import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, powerSaveBlocker, protocol, shell, Tray } from 'electron'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { buildIndex, closeByName, openByName, openIndexed, recentFiles } from './launcher.js'
import { sample } from './stats.js'
import { watchLowStock } from './logiflow.js'

// Secrets stay in the main process; the page only reaches Fish Audio through the IPC handlers below
try { process.loadEnvFile(join(app.getAppPath(), '.env')) } catch { /* no .env yet: handlers report it */ }
const { FISH_API_KEY, FISH_VOICE_ID, FISH_TTS_MODEL = 's2.1-pro', PYTHON = 'python', KEEP_AWAKE = 'ac' } = process.env

let win, tray, listener, ready = false, quitting = false
// CRONOS's own port, far from Vite's default 5173 that other projects (logiflow…) use. Keep it fixed: the page origin
// keys the anonymous Firebase login, so changing it starts a new, empty user (data was copied over on 2026-10-23).
const PORT = 47153

// ── 설정 (설정 메뉴·트레이가 같이 쓴다). 바꾼 값은 앱 데이터 폴더의 settings.json 에 남는다 ──
const SETTINGS = join(app.getPath('userData'), 'settings.json')
let settingsError = null
const saved = (() => { try { return JSON.parse(readFileSync(SETTINGS, 'utf8')) } catch (e) { settingsError = e.message; return {} } })()

// cronos.log next to settings.json: when CRONOS doesn't answer, this says whether it was even running and why it stopped
const LOG = join(app.getPath('userData'), 'cronos.log')
function log(...a) {
  try {
    if (statSync(LOG, { throwIfNoEntry: false })?.size > 1_000_000) writeFileSync(LOG, '') // keep it small
    appendFileSync(LOG, `${new Date().toLocaleString('ko-KR')} ${a.join(' ')}\n`)
  } catch { /* logging must never break the app */ }
}
process.on('uncaughtException', (e) => log('오류:', e.stack ?? e))
process.on('unhandledRejection', (e) => log('오류(promise):', e?.stack ?? e))
let listening = saved.listening ?? true
// "오늘 하루 숨기기": the day ('YYYY-MM-DD') CRONOS stays in the tray, even when restarted, and doesn't listen for
// "크로노스" (videos/TV kept being heard as a call and popped it up, 2026-11-21). Opening it from the tray ends the
// quiet day; at midnight it ends on its own and listening resumes.
let quietDay = saved.quietDay ?? null
const today = () => new Date().toLocaleDateString('sv-SE') // local date as YYYY-MM-DD
const quietToday = () => quietDay === today()
const hearing = () => listening && !quietToday()
let keepAwake = saved.keepAwake ?? KEEP_AWAKE // ac | always | off — .env is only the first-run default

// ── Windows 로그인 시 자동 실행 ──
// 로그인 때는 --hidden 으로 떠서 창 없이 트레이에서 "크로노스" 를 기다린다
app.setAppUserModelId('CRONOS') // also the registry value name of the login item
const HIDDEN = process.argv.includes('--hidden')
const LOGIN = { path: process.execPath, args: [app.getAppPath(), '--hidden'] } // Electron quotes each arg itself
const autostart = () => app.getLoginItemSettings(LOGIN).openAtLogin
const setAutostart = (on) => app.setLoginItemSettings({ ...LOGIN, openAtLogin: on })

async function fish(path, headers, body) {
  if (!FISH_API_KEY) throw new Error('.env에 FISH_API_KEY가 없어요')
  const r = await fetch(`https://api.fish.audio${path}`, { method: 'POST', headers: { Authorization: `Bearer ${FISH_API_KEY}`, ...headers }, body })
  if (r.status === 402) throw new Error('Fish Audio API 크레딧이 부족해요. fish.audio/app/developers 에서 충전해 주세요.')
  if (!r.ok) throw new Error(`Fish Audio ${r.status} ${(await r.text()).slice(0, 200)}`)
  return r
}

// Text → speech in CRONOS's Fish Audio voice, streamed: the page plays cronos-tts://speech/<id> while Fish is still
// sending the mp3, so the voice starts ~0.3 s after the request instead of after the whole file (~1.6 s measured).
// The request is made here first so a Fish error (no credit, bad key) still reaches the page as a message.
protocol.registerSchemesAsPrivileged([{ scheme: 'cronos-tts', privileges: { stream: true } }])
const speeches = new Map()
let speechId = 0
ipcMain.handle('fish:speak', async (_e, text) => {
  const body = JSON.stringify({ text, reference_id: FISH_VOICE_ID || undefined, format: 'mp3', latency: 'balanced' })
  const id = ++speechId
  speeches.set(id, await fish('/v1/tts', { model: FISH_TTS_MODEL, 'content-type': 'application/json' }, body))
  // a reply cut off by a newer one never plays its later sentences: drop those after a minute
  setTimeout(() => { speeches.get(id)?.body?.cancel(); speeches.delete(id) }, 60_000)
  return `cronos-tts://speech/${id}`
})
function serveSpeech(req) {
  const id = Number(new URL(req.url).pathname.slice(1))
  const r = speeches.get(id)
  speeches.delete(id)
  return r ? new Response(r.body, { headers: { 'content-type': 'audio/mpeg' } }) : new Response(null, { status: 404 })
}

// "크롬 실행해줘" / "기획안 열어줘": find a program, file or folder by name and open it
ipcMain.handle('system:open', (_e, { name, want }) => openByName(name, want))
// "크롬 꺼줘": close politely first; force only after the user confirms (renderer asks)
ipcMain.handle('system:close', (_e, { name, force }) => closeByName(name, force))
// 파일 메뉴: recently changed files, and opening one of them (only paths the index found)
ipcMain.handle('system:recent', () => recentFiles())
ipcMain.handle('system:openPath', (_e, path) => openIndexed(path))

const settingsState = () => ({
  listening, quietToday: quietToday(), autostart: autostart(), keepAwake, onBattery: powerMonitor.isOnBatteryPower(),
  whisperModel: process.env.WHISPER_MODEL ?? 'base', ttsModel: FISH_TTS_MODEL, customVoice: !!FISH_VOICE_ID,
})
function setSetting(key, value) {
  if (key === 'listening') listening = !!value
  if (key === 'quietToday') {
    quietDay = value ? today() : null
    if (value) { win?.hide(); log('오늘 하루 숨기기 - 자정까지 트레이에 숨기고 호출도 듣지 않음') }
    endAtMidnight()
  }
  tell(hearing() ? 'resume' : 'pause')
  if (key === 'autostart') setAutostart(!!value)
  if (key === 'keepAwake' && ['ac', 'always', 'off'].includes(value)) { keepAwake = value; updateKeepAwake() }
  try { writeFileSync(SETTINGS, JSON.stringify({ listening, keepAwake, quietDay })) } catch { /* still applied for this run */ }
  tray?.setContextMenu(trayMenu())
  win?.webContents.send('settings', settingsState())
  return settingsState()
}
// quietToday() turns false by itself at midnight; this only refreshes the tray checkbox and the page then
let midnight
function endAtMidnight() {
  clearTimeout(midnight)
  if (!quietToday()) return
  const next = new Date(); next.setHours(24, 0, 5, 0)
  midnight = setTimeout(() => {
    log('자정 - 오늘 하루 숨기기 끝, 다시 듣기')
    tell(hearing() ? 'resume' : 'pause')
    tray?.setContextMenu(trayMenu())
    win?.webContents.send('settings', settingsState())
  }, next - Date.now())
}
ipcMain.handle('settings:get', () => settingsState())
ipcMain.handle('settings:set', (_e, { key, value }) => setSetting(key, value))

// ── "크로노스" 상시 대기: voice/listen.py (로컬 Whisper) 를 자식 프로세스로 돌린다 ──
const send = (msg) => win?.webContents.send('voice', msg)
const tell = (cmd) => listener?.stdin.write(`${cmd}\n`)
ipcMain.on('voice', (_e, cmd) => tell(cmd)) // arm | disarm | mute | unmute
// "크로노스, 종료해줘": close to the tray like the window's X button; the listener keeps running so a call brings it back
ipcMain.on('window:hide', () => win?.hide())
ipcMain.on('log', (_e, line) => log(String(line).slice(0, 300))) // the page's timing lines (대화 속도)
// the page's own title bar buttons (the transparent window has no native ones); close goes to the tray like before
// isMaximized() always says false for a transparent window, so the size to go back to is remembered here
let restoreBounds = null
ipcMain.on('window:control', (_e, action) => {
  if (!win) return
  if (action === 'minimize') win.minimize()
  if (action === 'maximize') {
    if (restoreBounds) { win.setBounds(restoreBounds); restoreBounds = null } else { restoreBounds = win.getBounds(); win.maximize() }
  }
  if (action === 'close') win.close()
})
ipcMain.handle('voice:ready', () => ready) // a page that loads after the 'ready' event asks instead

function startListener() {
  const started = Date.now()
  listener = spawn(PYTHON, ['-X', 'utf8', fileURLToPath(new URL('../voice/listen.py', import.meta.url))], { windowsHide: true, env: process.env })
  let stderr = ''
  listener.stderr.on('data', (d) => { stderr = (stderr + d).slice(-500) })
  if (!hearing()) tell('pause') // turned off in settings or 오늘 하루 숨기기: keep the process, ignore the mic
  listener.on('error', (e) => send({ type: 'error', message: `음성 대기를 시작하지 못했어요 (${e.message}). Python이 설치되어 있는지 확인해 주세요.` }))
  createInterface({ input: listener.stdout }).on('line', (line) => {
    let msg
    try { msg = JSON.parse(line) } catch { return }
    if (msg.type === 'ready') { ready = true; log('음성 대기 준비됨') }
    if (msg.type === 'wake' || msg.type === 'command' || msg.type === 'error') log(`음성: ${msg.type}`, msg.text ?? msg.message ?? '')
    if (msg.type === 'wake' || msg.type === 'command') showWindow() // 창이 숨어 있어도 부르면 나온다
    send(msg)
  })
  listener.on('exit', (code) => {
    log(`음성 대기 종료 (코드 ${code})`, stderr.trim().split('\n').pop() ?? '')
    listener = null
    ready = false
    if (quitting) return
    const last = stderr.trim().split('\n').pop()
    send({ type: 'error', message: `음성 대기가 멈췄어요 (${code}): ${last ?? ''}` })
    // died right away = setup problem (missing package, no mic); don't spin. Otherwise restart.
    if (Date.now() - started > 15000) setTimeout(startListener, 3000)
  })
}

// Restart from scratch (used after resume: the mic stream and even the process can be stale)
function restartListener() {
  if (listener) {
    listener.removeAllListeners('exit') // our own kill, not a crash: no error, no auto-restart race
    listener.kill()
    listener = null
    ready = false
  }
  startListener()
}

// ── 절전 ──
// A sleeping laptop can't hear anything, so the only way to answer "크로노스" any time is to not sleep.
// keepAwake: ac = stay awake only while charging (default) · always · off. The screen still turns off.
let blocker = null
function updateKeepAwake() {
  const want = keepAwake === 'always' || (keepAwake === 'ac' && !powerMonitor.isOnBatteryPower())
  if (want === (blocker !== null)) return
  if (want) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else { powerSaveBlocker.stop(blocker); blocker = null }
  console.log(`[CRONOS] 절전 막기 ${want ? '켜짐' : '꺼짐'} (모드=${keepAwake}, 배터리=${powerMonitor.isOnBatteryPower()})`)
}

// CRONOS's own voice must not show up as a Windows media session (it would take over "지금 재생 중")
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling')

// ── 지금 재생 중: voice/media.py 가 Windows 미디어 세션(유튜브·넷플릭스·스포티파이…)을 알려 준다 ──
let media = null, lastMedia = null
ipcMain.on('media', (_e, cmd) => media?.stdin.write(`${cmd}\n`)) // toggle | play | pause | next | prev | seek <s>

function startMedia() {
  const started = Date.now()
  media = spawn(PYTHON, ['-X', 'utf8', fileURLToPath(new URL('../voice/media.py', import.meta.url))], { windowsHide: true, env: process.env })
  media.on('error', () => {}) // no Python: the panel just stays empty
  createInterface({ input: media.stdout }).on('line', (line) => {
    try { lastMedia = JSON.parse(line) } catch { return }
    win?.webContents.send('media', lastMedia)
  })
  media.on('exit', () => {
    media = null
    if (!quitting && Date.now() - started > 15000) setTimeout(startMedia, 3000) // crashed later: restart; failed at once: setup issue
  })
}

function showWindow() {
  if (quietToday()) setSetting('quietToday', false) // called or opened: the quiet day is over
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// CRONOS logo (the chronometer dial): window/taskbar icon, tray icon, and electron-builder's build.icon
const ICON = join(app.getAppPath(), 'build', 'icon.png')
// the taskbar button takes the window icon; an .ico carries 16–256 px versions so Windows doesn't shrink the big PNG
const WINDOW_ICON = process.platform === 'win32' ? join(app.getAppPath(), 'build', 'icon.ico') : ICON
const trayIcon = () => nativeImage.createFromPath(ICON).resize({ width: 32, height: 32, quality: 'best' })

const trayMenu = () => Menu.buildFromTemplate([
  { label: 'CRONOS 열기', click: showWindow },
  { label: '"크로노스" 음성 대기', type: 'checkbox', checked: listening, click: () => setSetting('listening', !listening) },
  { label: '오늘 하루 숨기기', type: 'checkbox', checked: quietToday(), click: () => setSetting('quietToday', !quietToday()) },
  { label: 'Windows 시작 시 자동 실행', type: 'checkbox', checked: autostart(), click: () => setSetting('autostart', !autostart()) },
  { type: 'separator' },
  { label: '종료', click: () => { quitting = true; app.quit() } },
])

function buildTray() {
  tray = new Tray(trayIcon())
  tray.setToolTip('CRONOS')
  tray.setContextMenu(trayMenu())
  tray.on('double-click', showWindow)
  tray.on('balloon-click', showWindow) // logiflow stock alerts
}

// `electron . --autostart=on|off` just (un)registers the login item and exits — no window, no lock
const autostartFlag = process.argv.find((a) => a.startsWith('--autostart='))
if (autostartFlag) {
  app.whenReady().then(() => {
    setAutostart(autostartFlag.endsWith('=on'))
    console.log(`CRONOS 자동 실행: ${autostart() ? '켜짐' : '꺼짐'}`)
    app.exit(0)
  })
} else if (!app.requestSingleInstanceLock()) {
  app.quit() // a second "npm run app" just focuses the first (and must not start its own server/listener meanwhile)
} else {
  app.on('second-instance', () => win && showWindow())
  app.whenReady().then(start)
}

// ponytail: dev only — loads the Vite dev server; for a packaged build load dist/index.html instead
async function start() {
  log(`CRONOS 시작 (${HIDDEN ? '로그인 자동 실행·숨김' : '창 표시'}, pid ${process.pid})`)
  log('설정:', JSON.stringify(settingsState()), settingsError ? `(settings.json 못 읽음: ${settingsError})` : '')
  protocol.handle('cronos-tts', serveSpeech)
  endAtMidnight()
  // root is explicit because at login Windows starts us in System32, not the project folder.
  // build outputs aren't source: watching them made Electron hold release\…\default_app.asar open so it couldn't be deleted
  const server = await createServer({ root: app.getAppPath(), server: { port: PORT, strictPort: true, watch: { ignored: ['**/release/**', '**/dist/**'] } } })
  try {
    await server.listen()
  } catch (e) {
    log('시작 실패:', e.message)
    dialog.showErrorBox('CRONOS를 시작하지 못했어요', `${e.message}\n\nCRONOS가 이미 실행 중이거나 다른 프로그램이 ${PORT} 포트를 쓰고 있어요.`)
    return app.exit(1)
  }

  nativeTheme.themeSource = 'dark' // dark title bar, scrollbars and menus even when Windows is in light mode
  win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 1280, minHeight: 760, autoHideMenuBar: true, icon: WINDOW_ICON,
    // see-through window: the page paints its own --ink at 75% and whatever is behind shows through it.
    // Plain transparency, not acrylic: acrylic's light frosted layer turned the navy background grey (2026-12-01).
    backgroundColor: '#00000000', transparent: true,
    // a transparent window has no native title bar: the page draws its own (.titlebar in App.jsx, 'window:control').
    // frame: false is what makes Electron honor its -webkit-app-region: drag, so the bar moves the window.
    frame: false,
    show: !HIDDEN && !quietToday(),
    // the page must keep handling voice events and timers while hidden in the tray
    webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), backgroundThrottling: false },
  })
  // The dev build runs electron.exe, and with an AppUserModelID the taskbar takes its name and icon from the Start
  // menu shortcut carrying that ID — with none it fell back to electron.exe's ("Electron", atom icon) despite `icon`.
  // So keep such a shortcut in the user's Start menu (rewritten each start, in case the project folder moves).
  if (process.platform === 'win32') {
    const target = { target: process.execPath, args: `"${app.getAppPath()}"`, cwd: app.getAppPath(), icon: WINDOW_ICON, iconIndex: 0,
      appUserModelId: 'CRONOS', description: 'CRONOS 음성 비서' }
    const lnk = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'CRONOS.lnk')
    if (!shell.writeShortcutLink(lnk, 'create', target)) log('시작 메뉴 바로가기를 만들지 못함:', lnk)
    win.setAppDetails({ appId: 'CRONOS', appIconPath: WINDOW_ICON, relaunchDisplayName: 'CRONOS', relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"` })
  }
  win.loadURL(`http://localhost:${PORT}/`)
  // Closing hides to the tray so "크로노스" can bring it back; quit from the tray menu
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide() } })
  // the page stays 'visible' when hidden (backgroundThrottling is off), so tell it: CRONOS stops talking when it's
  // closed to the tray, minimized, or another site/program comes in front ('blur')
  for (const ev of ['hide', 'minimize', 'blur']) win.on(ev, () => win.webContents.send('window:away'))

  buildTray()
  buildIndex().catch((e) => console.error('[CRONOS] index failed', e))
  setInterval(() => buildIndex().catch(() => {}), 30 * 60 * 1000) // pick up new installs/downloads
  updateKeepAwake()
  const powerChanged = () => { updateKeepAwake(); win.webContents.send('settings', settingsState()) }
  powerMonitor.on('on-ac', powerChanged)
  powerMonitor.on('on-battery', powerChanged)
  // after sleep (battery, lid closed, or KEEP_AWAKE=off) start listening again right away
  powerMonitor.on('suspend', () => log('절전 진입'))
  powerMonitor.on('resume', () => { log('절전 해제 - 음성 대기 다시 시작'); setTimeout(restartListener, 2000) }) // give the audio driver a moment
  // Start listening once the page can receive events; after a page reload, re-announce readiness
  win.webContents.on('did-finish-load', () => (listener ? ready && send({ type: 'ready' }) : startListener()))
  // system stats every 2 s, only while someone can see them (no netstat runs while hidden in the tray)
  setInterval(() => {
    if (win.isVisible() && !win.isMinimized()) sample().then((s) => win.webContents.send('stats', s), () => {})
  }, 2000)
  // media.py only reports changes, so a reloaded page gets the last known state replayed
  win.webContents.on('did-finish-load', () => (media ? lastMedia && win.webContents.send('media', lastMedia) : startMedia()))

  // logiflow: when a product's stock falls below its safety stock (or drops further while below it) CRONOS opens and
  // says so, plus a Windows notification. At startup only a notification summarizes what's already short, so a
  // login doesn't pop the window; on 오늘 하루 숨기기 it stays hidden too.
  const stockWatch = watchLowStock(process.env, ({ fresh, first }) => {
    if (!fresh.length) return
    const names = fresh.slice(0, 3).map((p) => `${p.name} ${p.stock}/${p.safetyStock}`).join(', ') + (fresh.length > 3 ? ` 외 ${fresh.length - 3}개` : '')
    log('logiflow 안전 재고 미달:', names)
    const speak = !first && !quietToday()
    if (speak) showWindow()
    win.webContents.send('logiflow', { fresh, speak })
    // a tray balloon, not `new Notification`: Electron's toasts drop an "Electron.lnk" (atom icon, CRONOS's app id)
    // into the Start menu, and the taskbar then showed CRONOS as Electron (2026-11-30)
    tray.displayBalloon({ title: `안전 재고 미달${first ? ` ${fresh.length}개` : ''} (logiflow)`, content: `${names} (현재/안전 재고)`,
      iconType: 'custom', icon: nativeImage.createFromPath(ICON) })
  }, (e) => log('logiflow 연동 오류:', e.code ?? e.message))
  if (!stockWatch) log('logiflow 연동 꺼짐 (.env 에 LOGIFLOW_* 없음)')

  app.on('before-quit', () => { log('CRONOS 종료 (트레이 메뉴 또는 Windows 종료)'); quitting = true; listener?.kill(); media?.kill(); server.close() })
}
