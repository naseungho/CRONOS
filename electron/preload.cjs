// CommonJS on purpose: sandboxed preload scripts can't be ES modules
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('cronos', {
  // Fish Audio TTS → a cronos-tts:// URL that streams the mp3 (play it right away). ipcRenderer.invoke prefixes errors with "Error invoking remote method …"; keep only our message
  speak: (text) =>
    ipcRenderer.invoke('fish:speak', text).catch((e) => {
      throw new Error(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }),
  // events from voice/listen.py: ready | wake | command | heard | timeout | error
  onVoice: (cb) => {
    const h = (_e, msg) => cb(msg)
    ipcRenderer.on('voice', h)
    return () => ipcRenderer.removeListener('voice', h)
  },
  // arm | disarm | mute | unmute
  voice: (cmd) => ipcRenderer.send('voice', cmd),
  // is the listener already up? (its 'ready' event may have fired before this page subscribed)
  voiceReady: () => ipcRenderer.invoke('voice:ready'),
  // close CRONOS's window to the tray (it keeps listening for "크로노스")
  hide: () => ipcRenderer.send('window:hide'),
  // one line into cronos.log (how long each spoken reply took)
  log: (line) => ipcRenderer.send('log', line),
  // title bar buttons: minimize | maximize (toggles) | close (to the tray)
  windowControl: (action) => ipcRenderer.send('window:control', action),
  // the window was minimized, closed to the tray, or another window came in front
  onAway: (cb) => {
    const h = () => cb()
    ipcRenderer.on('window:away', h)
    return () => ipcRenderer.removeListener('window:away', h)
  },
  // open a program/file/folder by spoken name → { ok, kind, name } | { ok: false, apps, items, error? }
  open: (name, want) => ipcRenderer.invoke('system:open', { name, want }),
  // close a running program → { ok, name } | { ok: false, notRunning | protected | stillRunning | error }
  close: (name, force) => ipcRenderer.invoke('system:close', { name, force }),
  // Windows media session (YouTube/Netflix/Spotify… in any app) → { session: null | { title, artist, service, playing, … } }
  onMedia: (cb) => {
    const h = (_e, msg) => cb(msg)
    ipcRenderer.on('media', h)
    return () => ipcRenderer.removeListener('media', h)
  },
  // toggle | play | pause | next | prev | seek <seconds>
  media: (cmd) => ipcRenderer.send('media', cmd),
  // 파일 메뉴: recently changed files → [{ name, path, folder, t }], and opening one of them
  recent: () => ipcRenderer.invoke('system:recent'),
  openPath: (path) => ipcRenderer.invoke('system:openPath', path),
  // 설정 메뉴: { listening, autostart, keepAwake, onBattery, whisperModel, ttsModel, customVoice }
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', { key, value }),
  onSettings: (cb) => {
    const h = (_e, s) => cb(s)
    ipcRenderer.on('settings', h)
    return () => ipcRenderer.removeListener('settings', h)
  },
  // logiflow products that just fell below their safety stock → { fresh: [{ id, name, stock, safetyStock }] }
  onLowStock: (cb) => {
    const h = (_e, msg) => cb(msg)
    ipcRenderer.on('logiflow', h)
    return () => ipcRenderer.removeListener('logiflow', h)
  },
  // this PC's usage every 2 s → { cpu, ram, ramUsed, ramTotal, disk, diskFree, diskTotal, drive, net: { down, up } bits/s | null }
  onStats: (cb) => {
    const h = (_e, s) => cb(s)
    ipcRenderer.on('stats', h)
    return () => ipcRenderer.removeListener('stats', h)
  },
})
