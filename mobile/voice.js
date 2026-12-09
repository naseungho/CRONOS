// Listen for one Korean utterance. '' when nothing was heard; throws 'mic-denied' if the mic is blocked.
// Inside the CRONOS Android app the WebView has no speech recognition, so the app's native recognizer
// (window.CronosAndroid.listen) answers through window.__cronosHeard instead.
export function listenOnce({ Recognition = globalThis.webkitSpeechRecognition, android = globalThis.CronosAndroid, host = globalThis } = {}) {
  if (android) {
    return new Promise((resolve, reject) => {
      host.__cronosHeard = (text) => {
        host.__cronosHeard = null
        if (text === null) reject(new Error('mic-denied'))
        else resolve(text)
      }
      android.listen()
    })
  }
  return new Promise((resolve, reject) => {
    const r = new Recognition()
    r.lang = 'ko-KR'
    r.interimResults = false
    let text = ''
    r.onresult = (e) => { text = e.results[0][0].transcript }
    r.onerror = (e) => (e.error === 'not-allowed' ? reject(new Error('mic-denied')) : resolve(''))
    r.onend = () => resolve(text)
    r.start()
  })
}

// "크로노스, 오늘 일정 알려줘" → '오늘 일정 알려줘'; just the name → ''; no call in it → null.
// The same misspellings the desktop's listener accepts (voice/listen.py WAKE), anywhere in the sentence.
const WAKE = /(?:크\s*로\s*노\s*[스즈]|클로노스|그로노스|크로노|c[h]?ronos)(?:야|아)?[\s,.!?~]*/i
export function wakeRest(text) {
  const m = text.match(WAKE)
  return m ? text.slice(m.index + m[0].length).trim() : null
}
