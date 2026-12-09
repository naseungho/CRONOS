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
