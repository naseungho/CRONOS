// Finds programs, files and folders on this PC by spoken name and opens them ("크롬 실행해줘", "기획안 열어줘").
// Runs in the Electron main process; the page only sends the name over IPC.
import { app, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join } from 'node:path'

// Electron's fs treats .asar archives as folders and keeps every one it reads open, which locked other Electron
// projects on the Desktop (their builds failed with EBUSY, 2026-11-30). original-fs is plain Node fs: .asar is a file.
const { readdir, stat } = createRequire(import.meta.url)('original-fs').promises

const norm = (s) => s.toLowerCase().replace(/[\s._\-()[\]]+/g, '')

// Spoken (Korean) name → shortcut name(s). Whisper usually writes English app names in Hangul.
// An array lists every name the shortcut might have (some installers name it in Korean: 카카오톡.lnk)
const ALIAS = {
  크롬: 'chrome', 구글크롬: 'chrome', 엣지: 'edge', 파이어폭스: 'firefox', 웨일: 'whale', 네이버웨일: 'whale',
  카톡: ['kakaotalk', '카카오톡'], 카카오톡: ['카카오톡', 'kakaotalk'], 디스코드: 'discord', 스팀: 'steam', 배틀넷: 'battle.net',
  에픽: 'epic games', 에픽게임즈: 'epic games', 오버울프: 'overwolf', 줌: 'zoom', 슬랙: 'slack', 노션: 'notion',
  코드: 'visual studio code', 브이에스코드: 'visual studio code', 비주얼스튜디오코드: 'visual studio code', 비에스코드: 'visual studio code',
  커서: 'cursor', 윈드서프: 'windsurf', 인텔리제이: 'intellij', 파이참: 'pycharm', 안드로이드스튜디오: 'android studio',
  깃허브데스크탑: 'github desktop', 올라마: 'ollama', 도커: 'docker',
  엑셀: 'excel', 워드: 'word', 파워포인트: 'powerpoint', 피피티: 'powerpoint', 아웃룩: 'outlook', 원노트: 'onenote',
  원드라이브: 'onedrive', 팀즈: 'teams', 한글: ['hwp', '한글'], 폴라리스: 'polaris office', 폴라리스오피스: 'polaris office',
  포토샵: 'photoshop', 일러스트레이터: 'illustrator', 프리미어: 'premiere', 피그마: 'figma', 블렌더: 'blender',
  스포티파이: 'spotify', 멜론: 'melon', 브이엘씨: 'vlc', 팟플레이어: 'potplayer', 곰플레이어: 'gom player', 오비에스: 'obs',
  로지텍: 'logi', 지허브: 'lghub', 엔비디아: 'nvidia', 넷마블: 'netmarble', 리그오브레전드: 'league of legends', 롤: 'league of legends',
}

// Windows built-ins that have no Start-menu shortcut
const BUILTIN = {
  계산기: 'calc.exe', 메모장: 'notepad.exe', 그림판: 'mspaint.exe', 캡처도구: 'snippingtool.exe', 캡쳐도구: 'snippingtool.exe',
  탐색기: 'explorer.exe', 파일탐색기: 'explorer.exe', 작업관리자: 'taskmgr.exe', 명령프롬프트: 'cmd.exe', 제어판: 'control.exe',
  설정: 'ms-settings:', 윈도우설정: 'ms-settings:',
}

const SITES = {
  유튜브: 'https://www.youtube.com', 유튜브뮤직: 'https://music.youtube.com', 넷플릭스: 'https://www.netflix.com', 티빙: 'https://www.tving.com',
  디즈니플러스: 'https://www.disneyplus.com', 쿠팡플레이: 'https://www.coupangplay.com', 웨이브: 'https://www.wavve.com', 왓챠: 'https://watcha.com',
  치지직: 'https://chzzk.naver.com', 스포티파이웹: 'https://open.spotify.com',
  네이버: 'https://www.naver.com', 구글: 'https://www.google.com', 지메일: 'https://mail.google.com',
}

// Programs come only from shortcuts. Executables/scripts are never opened as "files": a misheard name
// must not run an installer or a script sitting in Downloads.
const RISKY = new Set(['.exe', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.jar', '.reg', '.scr', '.com', '.lnk', '.url', '.sys', '.dll'])
const SKIP_DIR = /^(node_modules|\.|__pycache__|venv|\.venv|dist|build|target|site-packages|AppData|\$RECYCLE\.BIN)|^vosk-model/i
const APP_JUNK = /제거|uninstall|설치\s*-|manual|readme|release notes|module docs|help|도움말/i
const MAX_DEPTH = 6
const MAX_ENTRIES = 40000

let index = { apps: [], items: [], at: 0 } // items = files + folders

// A folder holding any of these is a code project (CRONOS, javis …): its files are still found by name,
// but kept out of "최근 수정한 파일", which would otherwise be all source files while developing
const PROJECT_MARKERS = new Set(['package.json', '.git', '__pycache__', 'requirements.txt', 'pyproject.toml', 'setup.py',
  'cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'gemfile', '.vscode', '.idea', 'node_modules', '.venv', 'venv'])
const isProject = (entries) => entries.some((e) => PROJECT_MARKERS.has(e.name.toLowerCase()) || /\.(sln|csproj)$/i.test(e.name))

async function walk(dir, depth, out, dev = false) {
  if (depth > MAX_DEPTH || out.length >= MAX_ENTRIES) return
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return } // no access: skip
  dev ||= isProject(entries) // everything below a project root counts as dev
  for (const e of entries) {
    if (out.length >= MAX_ENTRIES) return
    const path = join(dir, e.name)
    if (e.isDirectory()) {
      if (SKIP_DIR.test(e.name)) continue
      out.push({ kind: 'folder', name: e.name, key: norm(e.name), path, dev })
      await walk(path, depth + 1, out, dev)
    } else if (e.isFile() && !RISKY.has(extname(e.name).toLowerCase()) && !e.name.startsWith('~$')) {
      out.push({ kind: 'file', name: e.name, key: norm(basename(e.name, extname(e.name))), path, dev })
    }
  }
}

async function shortcuts(dir, out) {
  let entries
  try { entries = await readdir(dir, { withFileTypes: true, recursive: true }) } catch { return }
  for (const e of entries) {
    if (!e.isFile() || !/\.(lnk|url)$/i.test(e.name)) continue
    const name = basename(e.name, extname(e.name))
    if (!APP_JUNK.test(name)) out.push({ kind: 'app', name, key: norm(name), path: join(e.parentPath ?? e.path, e.name) })
  }
}

const KNOWN = ['desktop', 'documents', 'downloads', 'pictures', 'music', 'videos']
export const FOLDER_NAMES = { 바탕화면: 'desktop', 데스크탑: 'desktop', 문서: 'documents', 내문서: 'documents', 다운로드: 'downloads', 사진: 'pictures', 그림: 'pictures', 음악: 'music', 동영상: 'videos', 비디오: 'videos' }

export async function buildIndex() {
  const t = Date.now()
  const apps = [], items = []
  const roots = [...new Set(KNOWN.map((k) => { try { return app.getPath(k) } catch { return null } }).filter(Boolean))]
  await Promise.all([
    shortcuts(join(process.env.APPDATA ?? '', 'Microsoft/Windows/Start Menu/Programs'), apps),
    shortcuts(join(process.env.PROGRAMDATA ?? '', 'Microsoft/Windows/Start Menu/Programs'), apps),
    shortcuts(app.getPath('desktop'), apps),
    shortcuts(join(process.env.PUBLIC ?? 'C:/Users/Public', 'Desktop'), apps),
  ])
  for (const root of roots) await walk(root, 0, items)
  index = { apps, items, at: Date.now() }
  console.log(`[CRONOS] 프로그램 ${apps.length}개, 파일·폴더 ${items.length}개 파악 (${Date.now() - t}ms)`)
  return { apps: apps.length, items: items.length }
}

// Similarity 0..1 (Levenshtein), to absorb small recognition slips like "디스코드" → "discrod"
function similar(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 0
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return 1 - d[a.length][b.length] / Math.max(a.length, b.length)
}

// exact > starts with > contains > fuzzy; ties → shortest name (apps) / most recently changed (files)
function best(list, key, fuzzy) {
  const score = (k) => (k === key ? 4 : k.startsWith(key) ? 3 : k.includes(key) ? 2 : fuzzy && key.length >= 3 && similar(k, key) >= 0.75 ? 1 : 0)
  let top = 0, hits = []
  for (const it of list) {
    const s = score(it.key)
    if (s > top) { top = s; hits = [it] } else if (s && s === top) hits.push(it)
  }
  return hits
}

async function newest(hits) {
  const withTime = await Promise.all(hits.slice(0, 50).map(async (h) => ({ h, t: (await stat(h.path).catch(() => null))?.mtimeMs ?? 0 })))
  return withTime.sort((a, b) => b.t - a.t)[0].h
}

function findApp(raw) {
  for (const name of [ALIAS[norm(raw)] ?? [], raw].flat()) { // alias names first, then what was said
    const apps = best(index.apps, norm(name), true)
    if (apps.length) return apps.sort((a, b) => a.key.length - b.key.length)[0]
  }
  return null
}

// Resolve a spoken name. want: 'file' | 'folder' | undefined (anything, programs first)
export async function resolve(raw, want) {
  const key = norm(raw)
  if (!key) return null
  if (!want && BUILTIN[key]) return { kind: 'app', name: raw, builtin: BUILTIN[key] }
  if (!want && SITES[key]) return { kind: 'site', name: raw, url: SITES[key] }
  if (want !== 'file' && FOLDER_NAMES[key]) return { kind: 'folder', name: raw, path: app.getPath(FOLDER_NAMES[key]) }
  if (!want) {
    const hit = findApp(raw)
    if (hit) return hit
  }
  const pool = want ? index.items.filter((i) => i.kind === want) : index.items
  const hits = best(pool, key, false)
  return hits.length ? newest(hits) : null
}

export async function openByName(raw, want) {
  if (!index.at) await buildIndex()
  let hit = await resolve(raw, want)
  if (!hit && Date.now() - index.at > 10_000) { await buildIndex(); hit = await resolve(raw, want) } // newly installed/downloaded?
  if (!hit) return { ok: false, apps: index.apps.length, items: index.items.length }
  if (hit.url || hit.builtin?.endsWith(':')) await shell.openExternal(hit.url ?? hit.builtin)
  else if (hit.builtin) {
    // bare names like calc.exe need the shell's lookup (PATH + Store app aliases); openPath wants a full path
    // verbatim: Node would drop the empty "" window title and start would treat calc.exe as the title
    spawn('cmd.exe', ['/d', '/c', 'start', '""', hit.builtin], { windowsHide: true, detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref()
  } else {
    const err = await shell.openPath(hit.path) // '' on success
    if (err) return { ok: false, error: err, name: hit.name }
  }
  return { ok: true, kind: hit.kind, name: hit.name, path: hit.path }
}

// ── 파일 메뉴 ──
// Most recently changed files in the indexed folders (stat on demand: the index keeps names only)
export async function recentFiles(n = 15) {
  if (!index.at) await buildIndex()
  const files = index.items.filter((i) => i.kind === 'file' && !i.dev)
  const timed = await Promise.all(files.map(async (f) => ({ f, t: (await stat(f.path).catch(() => null))?.mtimeMs ?? 0 })))
  return timed.sort((a, b) => b.t - a.t).slice(0, n)
    .map(({ f, t }) => ({ name: f.name, path: f.path, folder: basename(dirname(f.path)), t }))
}

// The page may only open what the index found — never an arbitrary path it makes up
export async function openIndexed(path) {
  if (!index.items.some((i) => i.path === path)) return { ok: false, error: '목록에 없는 파일이에요' }
  const err = await shell.openPath(path)
  return err ? { ok: false, error: err } : { ok: true }
}

// ── 종료 ────────────────────────────────────────────────────────────────────
const run = promisify(execFile)

// What a built-in actually runs as (calc.exe hands off to the Store app CalculatorApp.exe)
const BUILTIN_EXE = {
  'calc.exe': 'CalculatorApp.exe', 'notepad.exe': 'Notepad.exe', 'mspaint.exe': 'mspaint.exe',
  'snippingtool.exe': 'SnippingTool.exe', 'taskmgr.exe': 'Taskmgr.exe', 'ms-settings:': 'SystemSettings.exe',
}
// Never closed by voice: the shell/taskbar, CRONOS itself and its listener, terminals, Windows internals
const PROTECTED = new Set(['explorer.exe', 'electron.exe', 'python.exe', 'pythonw.exe', 'node.exe', 'cmd.exe', 'powershell.exe',
  'pwsh.exe', 'conhost.exe', 'windowsterminal.exe', 'openconsole.exe', 'svchost.exe', 'csrss.exe', 'winlogon.exe', 'wininit.exe',
  'lsass.exe', 'services.exe', 'dwm.exe', 'system', 'smss.exe', 'taskhostw.exe', 'sihost.exe', 'ctfmon.exe', 'fontdrvhost.exe',
  'searchhost.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe', 'runtimebroker.exe', 'applicationframehost.exe'])

async function runningExes() {
  const { stdout } = await run('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true })
  return new Set(stdout.split(/\r?\n/).map((l) => l.split('","')[0].replace(/^"/, '').toLowerCase()).filter(Boolean))
}

// The exe a shortcut starts. Squirrel apps (Discord, Slack…) point at Update.exe --processStart Real.exe
function exeOf(hit) {
  if (hit.builtin) return BUILTIN_EXE[hit.builtin] ?? hit.builtin
  if (!hit.path?.toLowerCase().endsWith('.lnk')) return null
  try {
    const { target, args = '' } = shell.readShortcutLink(hit.path)
    return args.match(/--processStart\s+"?([^"\s]+\.exe)/i)?.[1] ?? (target.toLowerCase().endsWith('.exe') ? basename(target) : null)
  } catch { return null }
}

const stillRunning = async (exe) => (await runningExes()).has(exe.toLowerCase())

// Close a program by spoken name. Without force it asks the windows to close (like clicking X), so apps can
// offer to save; force (/F) is only used after the user confirms.
export async function closeByName(raw, force = false) {
  if (!index.at) await buildIndex()
  const key = norm(raw)
  const hit = BUILTIN[key] ? { name: raw, builtin: BUILTIN[key] } : findApp(raw)
  const running = await runningExes()
  let exe = hit && exeOf(hit)
  if (!exe || !running.has(exe.toLowerCase())) {
    // not from a shortcut (or the shortcut's exe isn't the running one): match running process names
    const keys = [ALIAS[key] ?? [], raw].flat().map(norm).filter((k) => k.length >= 3)
    exe = [...running].find((p) => keys.some((k) => norm(p.replace(/\.exe$/, '')).includes(k))) ?? null
  }
  const name = hit?.name ?? raw
  if (!exe) return { ok: false, notRunning: true, name }
  if (PROTECTED.has(exe.toLowerCase())) return { ok: false, protected: true, name, exe }
  try {
    await run('taskkill', ['/IM', exe, ...(force ? ['/F', '/T'] : [])], { windowsHide: true })
  } catch (e) {
    if (force) return { ok: false, error: (e.stderr || e.message).trim().slice(0, 120), name, exe }
    // e.g. "can only be terminated forcefully": treat like a window that didn't close → ask before forcing
  }
  const deadline = Date.now() + 4000 // tasklist itself takes ~0.5-1 s, so bound by time, not by tries
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400))
    if (!(await stillRunning(exe))) return { ok: true, name, exe }
  }
  return { ok: false, stillRunning: true, name, exe }
}
