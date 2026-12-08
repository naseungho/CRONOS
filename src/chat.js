// 대화 모드: friend-style small talk through a local Ollama model (nothing leaves this PC).
// EXAONE 3.5 is LG's Korean-first model; qwen3:4b on this PC is a thinking-only build that spends ~25 s per reply.
export const CHAT_MODEL = 'exaone3.5:7.8b'
const OLLAMA = 'http://127.0.0.1:11434/api/chat'
const KEEP = 12 // past messages sent along (6 exchanges), enough to follow the conversation

// Every sentence starts with a Fish Audio emotion cue ([happy] …): the voice (s2.1) acts it out and doesn't read it;
// the bubble drops it (stripCues). Only these English cues: Fish knows them, and a short list keeps EXAONE consistent.
export const CUES = ['happy', 'excited', 'delighted', 'laughing', 'surprised', 'curious', 'empathetic', 'sad', 'worried', 'sighing', 'calm', 'soft tone']
export const stripCues = (s) => s.replace(/\[[^\]]*\]\s*/g, '').trim()

const persona = (user, context) => `너는 '크로노스'야. ${user}의 오래된 친구처럼 반말로 편하게, 감정을 담아 이야기해.
- 대답은 소리 내어 읽혀. 친구가 말하듯 한두 문장, 길어도 50자 안팎으로 짧게. 이모지·목록·마크다운은 쓰지 마.
- 진짜 친구처럼 감정을 드러내: 기쁜 일엔 같이 신나고, 힘든 일엔 진심으로 걱정하고, 놀라면 놀라. "와", "헐", "아이고", "에이", "하하" 같은 감탄사와 맞장구를 자연스럽게 써.
- 대답 맨 앞에 지금 감정을 대괄호로 하나 붙여. 중간에 감정이 바뀌면 바뀐 문장 앞에 새로 붙여. 쓸 수 있는 것: ${CUES.map((c) => `[${c}]`).join(' ')}
  예: [empathetic] 아이고, 오늘 진짜 힘들었겠다. [curious] 무슨 일 있었어?
- 맞장구치고 공감해 줘. 되묻는 건 한 번에 질문 하나만, 매번 하지는 마.
- 조언을 늘어놓지 말고, 묻지 않은 일정·날씨 이야기는 꺼내지 마.
- 모르는 건 지어내지 말고 모른다고 해.
지금 상황: ${context}`

// load the model onto the GPU when 대화 모드 turns on, so the first reply doesn't wait ~10 s for it
export const warmUp = () => fetch(OLLAMA, { method: 'POST', body: JSON.stringify({ model: CHAT_MODEL, messages: [], keep_alive: '30m' }) }).catch(() => {})

// the model adds emoji and markdown (**bold**, # headings) despite being told not to, and TTS would try to read them
const clean = (s) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}*#`_]/gu, '').trim()
const SENTENCE = /^[\s\S]*?[.!?…~]+(?=\s)/ // up to sentence-ending punctuation that is followed by more text

// Yields the reply sentence by sentence while the model is still writing, so CRONOS can start talking after the
// first one (~0.3 s) instead of after the whole reply (~1 s).
// history: [{ role: 'user' | 'assistant', content }], oldest first
export async function* chatSentences(history, text, { user, context }) {
  const r = await fetch(OLLAMA, {
    method: 'POST',
    body: JSON.stringify({
      model: CHAT_MODEL,
      stream: true,
      keep_alive: '30m', // stays loaded on the GPU between turns; the first reply after that takes a few seconds longer
      options: { temperature: 0.8, num_predict: 120 },
      // the reply is pre-started with "[" so it has to open with its emotion cue (EXAONE often left the first sentence bare)
      messages: [{ role: 'system', content: persona(user, context) }, ...history.slice(-KEEP), { role: 'user', content: text }, { role: 'assistant', content: '[' }],
    }),
  })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Ollama ${r.status}`)
  // the stream is one JSON object per line: { message: { content: '<next few characters>' }, done }
  let rest = '', said = '[', cue = 'calm'
  // EXAONE tags only some sentences, often mid-sentence ("와, [happy] 축하해!"): each sentence is voiced on its own,
  // so put its cue in front, or carry the last one over
  const voiced = (sentence) => {
    const found = [...sentence.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].trim()).filter((c) => CUES.includes(c))
    if (found.length) cue = found.at(-1)
    const text = clean(stripCues(sentence))
    return text && `[${cue}] ${text}`
  }
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines.filter(Boolean)) said += JSON.parse(line).message?.content ?? ''
    for (let m; (m = said.match(SENTENCE)); said = said.slice(m[0].length)) {
      const s = voiced(m[0])
      if (s) yield s
    }
  }
  const last = voiced(said)
  if (last) yield last
}
