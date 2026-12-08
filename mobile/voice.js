// Listen for one Korean utterance. '' when nothing was heard; throws 'mic-denied' if the mic is blocked.
export function listenOnce({ Recognition = globalThis.webkitSpeechRecognition } = {}) {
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
