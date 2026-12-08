// CRONOS's voice, shared by the desktop app (local Ollama) and the phone server (Gemini): persona prompt,
// emotion cues, and the sentence splitting that feeds TTS.
import { weatherReply } from './weather.js'

// Every sentence starts with a Fish Audio emotion cue ([happy] …): the voice (s2.1) acts it out and doesn't read it;
// the bubble drops it (stripCues). Only these English cues: Fish knows them, and a short list keeps EXAONE consistent.
export const CUES = ['happy', 'excited', 'delighted', 'laughing', 'surprised', 'curious', 'empathetic', 'sad', 'worried', 'sighing', 'calm', 'soft tone']
export const stripCues = (s) => s.replace(/\[[^\]]*\]\s*/g, '').trim()

export const persona = (user, context) => `너는 '크로노스'야. ${user}의 오래된 친구처럼 반말로 편하게, 감정을 담아 이야기해.
- 대답은 소리 내어 읽혀. 친구가 말하듯 한두 문장, 길어도 50자 안팎으로 짧게. 이모지·목록·마크다운은 쓰지 마.
- 진짜 친구처럼 감정을 드러내: 기쁜 일엔 같이 신나고, 힘든 일엔 진심으로 걱정하고, 놀라면 놀라. "와", "헐", "아이고", "에이", "하하" 같은 감탄사와 맞장구를 자연스럽게 써.
- 대답 맨 앞에 지금 감정을 대괄호로 하나 붙여. 중간에 감정이 바뀌면 바뀐 문장 앞에 새로 붙여. 쓸 수 있는 것: ${CUES.map((c) => `[${c}]`).join(' ')}
  예: [empathetic] 아이고, 오늘 진짜 힘들었겠다. [curious] 무슨 일 있었어?
- 맞장구치고 공감해 줘. 되묻는 건 한 번에 질문 하나만, 매번 하지는 마.
- 조언을 늘어놓지 말고, 묻지 않은 일정·날씨 이야기는 꺼내지 마.
- 모르는 건 지어내지 말고 모른다고 해.
지금 상황: ${context}`

// the model adds emoji and markdown (**bold**, # headings) despite being told not to, and TTS would try to read them
const clean = (s) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}*#`_]/gu, '').trim()
const SENTENCE = /^[\s\S]*?[.!?…~]+(?=\s)/ // up to sentence-ending punctuation that is followed by more text

// Turns a stream of text chunks into voiced sentences ("[cue] sentence") while the model is still writing.
// opening: text already put in the model's mouth (Ollama pre-starts the reply with "[")
export async function* voicedSentences(chunks, opening = '') {
  let said = opening, cue = 'calm'
  // EXAONE tags only some sentences, often mid-sentence ("와, [happy] 축하해!"): each sentence is voiced on its own,
  // so put its cue in front, or carry the last one over
  const voiced = (sentence) => {
    const found = [...sentence.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim()).filter((c) => CUES.includes(c))
    if (found.length) cue = found.at(-1)
    const text = clean(stripCues(sentence))
    return text && `[${cue}] ${text}`
  }
  for await (const chunk of chunks) {
    said += chunk
    for (let m; (m = said.match(SENTENCE)); said = said.slice(m[0].length)) {
      const s = voiced(m[0])
      if (s) yield s
    }
  }
  const last = voiced(said)
  if (last) yield last
}

// what the chat model should know about right now, in one line
export function chatContext(now, events, todos, weather) {
  const left = todos.filter((t) => !t.done).map((t) => t.text)
  return [
    now.toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long', hour: 'numeric', minute: '2-digit' }),
    weather ? weatherReply(weather) : '날씨 정보 없음',
    events.length ? `오늘 일정: ${events.map((e) => `${e.time} ${e.title}`).join(', ')}` : '오늘 일정 없음',
    left.length ? `남은 할 일: ${left.join(', ')}` : '남은 할 일 없음',
  ].join(' / ')
}
