# CRONOS 폰 버전 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 노트북 없이 안드로이드 크롬에서 도는 CRONOS 웹앱 — 노트북과 같은 일정·할 일, 친구 대화(Gemini) + Fish 목소리.

**Architecture:** 폰 화면은 `mobile/`(Vite + React, 기존 `src/`의 commands·firebase·weather·persona 재사용)로 만들어 Vercel에 정적 배포한다. 비밀 키가 필요한 두 가지(Gemini 대화, Fish 목소리)만 Vercel 서버 함수 `api/chat.js`, `api/tts.js`가 맡고, Firebase ID 토큰 + 허용 uid 하나로 보호한다. 일정·할 일은 폰이 Firestore를 직접 읽고 쓴다. 로그인은 노트북 익명 사용자에 이메일·비밀번호를 연결해 같은 uid를 두 기기가 쓴다.

**Tech Stack:** React 19, Vite 8, Firebase JS SDK 13 (Auth, Firestore), Vercel Node 서버 함수, `jose`(토큰 검사, 새 의존성 하나), Gemini REST API(SDK 없이 fetch), Fish Audio REST, 안드로이드 크롬 Web Speech API(`webkitSpeechRecognition`).

**Spec:** `docs/superpowers/specs/2026-12-08-cronos-phone-design.md`

## Global Constraints

- 대상: 안드로이드 크롬만. 아이폰·상시 "크로노스" 호출은 하지 않는다(버튼 눌러 말하기).
- 대화 두뇌: Gemini API **무료 등급**, Flash-Lite 계열. 모델 id는 환경 변수 `GEMINI_MODEL`(기본값은 구현 시 https://ai.google.dev/gemini-api/docs/pricing 에서 무료 등급 Flash-Lite id로 확인해 넣는다).
- 목소리: Fish Audio, `FISH_VOICE_ID`, 모델 헤더 `FISH_TTS_MODEL`(현재 `s2.1-pro-free`), 감정 표시 `[happy]` 등은 텍스트에 그대로 넣는다(읽지 않고 연기됨).
- 비밀 키 `GEMINI_API_KEY`, `FISH_API_KEY`, `FISH_VOICE_ID`, `ALLOWED_UID`는 **Vercel 환경 변수에만**. `mobile/`과 `src/` 어디에도 넣지 않는다.
- Firestore 경로·규칙은 그대로: `users/{uid}/todos`, `users/{uid}/events`, `firestore.rules`(본인 uid만).
- 로그인: 이메일·비밀번호. 노트북은 기존 익명 사용자(`qQX9Tf0Z…`)에 **link**(uid 유지), 연결 뒤 로그인 화면 없이 계속 열림. 폰은 같은 이메일로 로그인.
- 대화: 추가·삭제(parseTodo/parseEvent/parseRemove)만 바로 실행, 나머지는 모두 친구 대화. 대화 모델에 지금 시각·부산 날씨·오늘 일정·남은 할 일을 함께 보낸다(사용자 승인). 대화 기억은 폰 안 최근 12개 메시지(6번 주고받음)만.
- 화면 색·글꼴은 노트북 CRONOS(`src/index.css`의 토큰, IBM Plex Sans KR, Cinzel) 따름. **UI는 적용 전에 미리보기를 보여 주고 사용자 승인**(사용자 원칙).
- 노트북 CRONOS의 기존 동작(음성 호출, 대화 모드, Ollama, 명령)은 바뀌면 안 된다.

## Review Focus

1. 폰 음성 인식이 아무것도 못 듣거나(no-speech) 마이크 권한이 거부됨 → 멈추지 말고 "잘 못 들었어요. 다시 눌러 말해 주세요" / 권한 안내를 화면에 표시. → Task 6 `mobile/voice.check.js`.
2. Gemini 무료 등급 한도 초과(HTTP 429) → 서버가 `{ error: 'busy' }`로 바꾸고, 폰은 "지금 대화가 많아요. 잠시 뒤에 다시 말해 줘"를 말풍선에 표시. → Task 4 `api/chat.check.js`.
3. 로그인 토큰 만료(1시간) → 폰은 요청마다 `auth.currentUser.getIdToken()`(자동 갱신)으로 새 토큰을 쓴다. → Task 6 `mobile/api.check.js`.
4. Fish 실패(402 크레딧 부족 등) → 대답 글은 그대로 보이고 목소리만 빠짐, 오류 문구 한 줄. → Task 6 `mobile/api.check.js`.
5. 허용되지 않은 사용자가 `/api/tts`에 아주 긴 글을 보내 크레딧을 태우는 것 → 토큰·uid 검사 + 글자 수 300자 제한. → Task 3, Task 5 테스트.

---

## File Structure

| 파일 | 할 일 |
|---|---|
| `src/persona.js` (새) | 친구 말투 시스템 프롬프트 `persona`, `CUES`, `stripCues`, 문장 나누기+감정 표시 정리 `voicedSentences`, `chatContext` — 노트북·서버·폰이 함께 씀 |
| `src/persona.check.js` (새) | 위 모듈 확인 스크립트 (`node src/persona.check.js`) |
| `src/chat.js` (수정) | Ollama 호출만 남기고 persona 쪽은 `src/persona.js`에서 가져옴 |
| `src/App.jsx` (수정) | `chatContext`를 `src/persona.js`에서 가져옴 |
| `src/firebase.js` (수정) | 로그인 함수 추가: 이메일 연결·로그인, 익명 대체 여부 옵션 |
| `src/Sidebar.jsx` (수정) | 설정 메뉴에 '계정' 칸(이 기기를 계정에 연결 / 로그인) |
| `api/_auth.js` (새) | Firebase ID 토큰 검사 + 허용 uid 확인 |
| `api/_gemini.js` (새) | Gemini 스트리밍 → 감정 표시 붙은 문장들 |
| `api/chat.js`, `api/tts.js` (새) | Vercel 서버 함수 |
| `api/*.check.js` (새) | 서버 쪽 확인 스크립트 |
| `mobile/` (새) | `index.html`, `main.jsx`, `Phone.jsx`, `phone.css`, `route.js`, `voice.js`, `api.js`, `manifest.webmanifest`, `vite.config.js`, `*.check.js` |
| `vercel.json` (새) | 빌드 명령·출력 폴더 |
| `package.json` (수정) | `jose` 의존성, 스크립트 `mobile:dev`, `mobile:build`, `check` |

---

### Task 1: 공용 말투 모듈 `src/persona.js`

**Files:**
- Create: `src/persona.js`, `src/persona.check.js`
- Modify: `src/chat.js` (persona/CUES/stripCues/voiced 로직을 옮겨 온 import로 교체), `src/App.jsx` (`chatContext` 함수 삭제 → import)

**Interfaces:**
- Produces:
  - `persona(user: string, context: string): string` — 지금 `src/chat.js`의 문구 그대로.
  - `CUES: string[]`, `stripCues(s: string): string` — 그대로 옮김.
  - `async function* voicedSentences(chunks: AsyncIterable<string>, opening = ''): AsyncGenerator<string>` — 글 조각 스트림을 받아 문장마다 `"[cue] 문장"`을 내놓음. 규칙은 지금 `chatSentences`의 `voiced()`와 같음(문장 안 첫 감정은 앞으로, 없으면 이전 것, 처음엔 `calm`, 목록 밖 표시는 버림, 이모지·마크다운 제거). `opening`은 Ollama 미리 채움(`'['`)용.
  - `chatContext(now: Date, events, todos, weather): string` — `src/App.jsx`에서 그대로 옮김.

- [ ] **Step 1: 확인 스크립트 작성** — `src/persona.check.js` (`src/commands.check.js`와 같은 node:assert 방식)

```js
const from = (...parts) => (async function* () { yield* parts })()
const all = async (g) => { const out = []; for await (const s of g) out.push(s); return out }
assert.deepEqual(await all(voicedSentences(from('happy] 와! 축하', '해! 대단하다.'), '[')), ['[happy] 와!', '[happy] 축하해!', '[happy] 대단하다.'])
assert.deepEqual(await all(voicedSentences(from('아, [sad] 힘들었구나. 쉬어.'))), ['[sad] 아, 힘들었구나.', '[sad] 쉬어.'])
assert.deepEqual(await all(voicedSentences(from('그냥 말. [foo] 이상한 표시.'))), ['[calm] 그냥 말.', '[calm] 이상한 표시.'])
assert.deepEqual(await all(voicedSentences(from('**굵게** 😀 끝'))), ['[calm] 굵게  끝']) // 지금 clean()과 같은 결과(공백 둘)
assert.equal(stripCues('[happy] 와! [sad] 음'), '와! 음')
assert.match(chatContext(new Date(2026, 11, 8, 17, 0), [{ time: '15:00', title: '팀 회의' }], [{ text: '장보기', done: false }, { text: '끝난 일', done: true }], null),
  /12월 8일.*날씨 정보 없음 \/ 오늘 일정: 15:00 팀 회의 \/ 남은 할 일: 장보기$/)
console.log('persona: all checks passed')
```

- [ ] **Step 2: 실행해서 실패 확인** — Run: `node src/persona.check.js` / Expected: FAIL (`Cannot find module './persona.js'`)
- [ ] **Step 3: `src/persona.js` 구현, `src/chat.js`·`src/App.jsx`가 import 하도록 수정** — `chatSentences`는 Ollama 응답 줄을 글 조각으로 바꿔 `voicedSentences(…, '[')`에 넘기기만 한다. 기존 동작 불변.
- [ ] **Step 4: 통과 확인** — Run: `node src/persona.check.js && node src/commands.check.js` / Expected: `persona: all checks passed`, `commands: all checks passed`
- [ ] **Step 5: 노트북 대화 모드 회귀 확인** — 노트북 CRONOS(WMI로 `--remote-debugging-port=9223`)에서 대화 모드로 "나 시험 합격했어!" 입력 → 말풍선에 대괄호 없음, 목소리 재생됨, `cronos.log`에 오류 없음.
- [ ] **Step 6: Commit** — `git add src/persona.js src/persona.check.js src/chat.js src/App.jsx && git commit -m "refactor: share CRONOS persona and voiced sentence splitting"`

### Task 2: 이메일 로그인 연결 (노트북)

**Files:**
- Modify: `src/firebase.js`, `src/Sidebar.jsx`(설정 화면), `src/index.css`
- 사람 작업: Firebase 콘솔 → Authentication → 로그인 방법 → **이메일/비밀번호 사용 설정** (사용자가 직접)

**Interfaces:**
- Produces (from `src/firebase.js`):
  - `onUser(cb: (uid: string|null, user) => void, onError, { anonymous = true } = {})` — 로그인 사용자가 없으면 `anonymous`일 때만 익명 로그인(노트북), 아니면 `cb(null)`(폰 → 로그인 화면).
  - `linkEmail(email, password): Promise<void>` — `linkWithCredential(auth.currentUser, EmailAuthProvider.credential(email, password))`. uid 유지.
  - `signInEmail(email, password): Promise<void>` — `signInWithEmailAndPassword`.
  - `idToken(): Promise<string>` — `auth.currentUser.getIdToken()` (만료 시 자동 갱신).
  - `currentEmail(): string|null`.

- [ ] **Step 1: 데이터 위치 확인** — Firebase 콘솔 Firestore에서 `users/` 아래 문서가 있는 uid가 `qQX9Tf0Zo4fjOxskVxymzWPz6dE2` 하나뿐인지 확인. 다른 uid에 일정·할 일이 있으면 멈추고 사용자에게 알림(옮긴 뒤 진행).
- [ ] **Step 2: 설정 화면 '계정' 칸 미리보기** — 익명일 때: 이메일·비밀번호 입력 + [이 기기를 계정에 연결] + [기존 계정으로 로그인] / 연결 뒤: "연결됨: ○○@○○" 한 줄. 노트북 앱에 CSS·DOM을 임시로 입혀 캡처 → 사용자 승인. 승인 전엔 Step 3로 가지 않는다.
- [ ] **Step 3: `src/firebase.js` 함수와 설정 '계정' 칸 구현** — 실패 문구: `auth/email-already-in-use` → "이미 있는 계정이에요. [기존 계정으로 로그인]을 눌러 주세요", `auth/weak-password` → "비밀번호는 6자 이상", `auth/wrong-password`·`auth/invalid-credential` → "이메일이나 비밀번호가 맞지 않아요".
- [ ] **Step 4: 실제 연결 확인** — 사용자가 노트북 설정에서 이메일로 연결 → CDP로 `auth.currentUser.uid`가 그대로 `qQX9Tf0Z…`이고 `isAnonymous === false`, 일정·할 일 목록이 전과 같음, CRONOS 재시작 후에도 같은 uid·로그인 화면 없음.
- [ ] **Step 5: Commit** — `git commit -m "feat: link the desktop's user to an email account"`

### Task 3: 서버 토큰 검사 `api/_auth.js`

**Files:**
- Create: `api/_auth.js`, `api/_auth.check.js`
- Modify: `package.json` (`jose` 추가: `npm install jose`)

**Interfaces:**
- Produces: `async function checkUser(authorization: string|undefined, { projectId, allowedUid, jwks }): Promise<string>` — `Bearer <ID 토큰>`을 `jose.jwtVerify`로 검사(issuer `https://securetoken.google.com/${projectId}`, audience `projectId`), `sub === allowedUid`가 아니면 throw. 기본 `jwks`는 `createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'))`.
- `class Unauthorized extends Error` — 핸들러가 401로 바꿈.

- [ ] **Step 1: 확인 스크립트** — 로컬에서 `generateKeyPair('RS256')`로 키를 만들고 `createLocalJWKSet`을 `jwks`로 넘겨:
  - 허용 uid로 서명한 토큰 → `checkUser` 가 uid 반환
  - 헤더 없음, `Bearer` 아님, 다른 uid(`sub: 'someone-else'`), 다른 audience, 만료된 토큰 → 모두 `Unauthorized`
- [ ] **Step 2: 실패 확인** — `node api/_auth.check.js` / Expected: FAIL (모듈 없음)
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: `auth: all checks passed`
- [ ] **Step 5: Commit** — `git commit -m "feat(api): verify Firebase ID token and allowed uid"`

### Task 4: 대화 서버 함수 `api/chat.js`

**Files:**
- Create: `api/_gemini.js`, `api/chat.js`, `api/chat.check.js`

**Interfaces:**
- Consumes: `persona`, `voicedSentences` (Task 1), `checkUser`, `Unauthorized` (Task 3).
- Produces:
  - `async function* geminiSentences({ history, text, user, context }, { key, model, fetch }): AsyncGenerator<string>` — `POST https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse` (헤더 `x-goog-api-key`), `systemInstruction` = `persona(user, context)`, `contents` = history(최근 12개, role `user`/`model`) + 이번 말, `generationConfig: { temperature: 0.8, maxOutputTokens: 200 }`. SSE의 `candidates[0].content.parts[].text`를 글 조각으로 `voicedSentences`에 넘김. HTTP 429 → `throw new Busy()`, 그 외 실패 → `throw new Error('gemini <status>')`.
  - `api/chat.js` 기본 내보내기 `handler(req, res)`: POST만, `checkUser` 실패 → 401 `{"error":"unauthorized"}`. 성공 → `Content-Type: application/x-ndjson`, 문장마다 `{"say":"[happy] 와!"}\n` 한 줄씩 flush, `Busy` → `{"error":"busy"}\n`, 그 외 → `{"error":"failed"}\n`. 본문: `{ history, text, context }` (`text` 1~500자, 아니면 400). `user` 이름은 서버 상수 `'나승호'`.

- [ ] **Step 1: 확인 스크립트** — 가짜 `fetch`로:
  - SSE 두 조각 `"[excited] 와! 정말"`, `" 축하해!"` → `['[excited] 와!', '[excited] 정말 축하해!']`
  - 요청 본문에 `systemInstruction`이 persona 문구를 담고, history의 `assistant`가 `model` role로 바뀜
  - 429 응답 → `Busy`
  - `handler`: 토큰 없는 요청 → 401, 빈 `text` → 400
- [ ] **Step 2: 실패 확인** — `node api/chat.check.js`
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: `chat: all checks passed`
- [ ] **Step 5: 실제 Gemini 한 번 확인** — 사용자가 Google AI Studio에서 무료 API 키를 만들어 `api/.env.local`(git 제외)에 넣으면, `node -e`로 `geminiSentences({ history: [], text: '나 시험 합격했어!', … })` → 감정 표시로 시작하는 반말 문장 1~3개.
- [ ] **Step 6: Commit** — `git commit -m "feat(api): Gemini friend chat streamed as voiced sentences"`

### Task 5: 목소리 서버 함수 `api/tts.js`

**Files:**
- Create: `api/tts.js`, `api/tts.check.js`

**Interfaces:**
- Consumes: `checkUser` (Task 3).
- Produces: `handler(req, res)` — POST `{ text }`(1~300자, 아니면 400), 토큰 실패 401. `https://api.fish.audio/v1/tts`에 `{ text, reference_id: FISH_VOICE_ID, format: 'mp3', latency: 'balanced' }`, 헤더 `model: FISH_TTS_MODEL`, 응답 mp3를 `audio/mpeg`로 그대로 스트리밍. Fish 402 → 502 `{"error":"no-credit"}`, 그 외 실패 → 502 `{"error":"tts"}`.

- [ ] **Step 1: 확인 스크립트** — 가짜 `fetch`·가짜 `res`로: 토큰 없음 → 401, 301자 → 400, Fish로 보낸 본문에 `reference_id`와 `[happy]` 표시가 그대로, Fish 402 → 502 `no-credit`.
- [ ] **Step 2: 실패 확인** — `node api/tts.check.js`
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: `tts: all checks passed`
- [ ] **Step 5: Commit** — `git commit -m "feat(api): Fish voice proxy behind login"`

### Task 6: 폰 앱 `mobile/`

**Files:**
- Create: `mobile/index.html`, `mobile/main.jsx`, `mobile/Phone.jsx`, `mobile/phone.css`, `mobile/route.js`, `mobile/voice.js`, `mobile/api.js`, `mobile/manifest.webmanifest`, `mobile/vite.config.js`, `mobile/route.check.js`, `mobile/voice.check.js`, `mobile/api.check.js`
- Modify: `package.json` 스크립트 `"mobile:dev": "vite --config mobile/vite.config.js"`, `"mobile:build": "vite build --config mobile/vite.config.js"`

**Interfaces:**
- Consumes: `src/commands.js`(parseTodo, parseEvent, parseRemove, dateLabel), `src/firebase.js`(onUser `{ anonymous: false }`, signInEmail, idToken, watchTodos, watchEvents, addTodo, addEvent, removeTodo, removeEvent, upcomingEvents), `src/weather.js`(fetchWeather, CITY, describe), `src/persona.js`(chatContext, stripCues), `/api/chat`, `/api/tts`.
- Produces:
  - `route(cmd: string, now: Date): { kind: 'todo'|'event'|'remove'|'chat', … }` — 노트북 `handle()`의 추가·삭제 판단과 같은 순서(parseTodo → parseEvent → parseRemove), 그 외 전부 `chat`. 노트북의 `reply()` 키워드 조회는 쓰지 않는다.
  - `listenOnce({ Recognition = window.webkitSpeechRecognition } = {}): Promise<string>` — `lang 'ko-KR'`, `interimResults false`, 한 번 듣고 끝. no-speech → `''`, `not-allowed` → `throw new Error('mic-denied')`.
  - `async function* chat(history, text, context, { token, fetch }): AsyncGenerator<string>` — `/api/chat` NDJSON을 읽어 `say`를 내놓음, `error: 'busy'`·401·네트워크 오류 → 정해진 한국어 문구를 `[calm] …`으로 내놓고 끝.
  - `async function voice(text, { token, fetch }): Promise<string|null>` — `/api/tts` → blob URL, 실패면 `null`(글은 그대로 두고 목소리만 생략).
- 화면: 스펙의 폰 스케치(시계·날씨 / 오늘 일정·할 일 / 마지막 대화 / 마이크 버튼 + [오늘 일정][할 일][날씨] 버튼), 로그인 안 됐으면 이메일·비밀번호 로그인 화면.
  마이크 옆에 작은 글 입력칸을 둔다(시끄러운 밖에서 쓰고, 시험도 이 칸으로 한다 — 계획 작성자의 판단). 말과 글은 같은 `run(text)`로 처리.

- [ ] **Step 1: 확인 스크립트 작성**
  - `route.check.js`: `'장보기 할 일 추가해줘'` → todo `장보기`; `'내일 오후 3시에 팀 회의 일정 추가해줘'` → event; `'치과 일정 취소해줘'` → remove; `'내일 일정 많아서 피곤해'`, `'오늘 일정 알려줘'`, `'날씨 어때'` → chat.
  - `voice.check.js`: 가짜 Recognition이 결과 `'안녕'` → `'안녕'`; `error: 'no-speech'` → `''`; `error: 'not-allowed'` → `mic-denied` throw.
  - `api.check.js`: NDJSON 두 줄 → 두 문장; `{"error":"busy"}` → `'[calm] 지금 대화가 많아요. 잠시 뒤에 다시 말해 줘.'`; 401 → `'[calm] 다시 로그인해 줘.'`; 요청마다 `token` 함수를 새로 불러 헤더에 넣음(만료 대비); `voice`가 502를 받으면 `null`.
- [ ] **Step 2: 실패 확인** — `node mobile/route.check.js && node mobile/voice.check.js && node mobile/api.check.js`
- [ ] **Step 3: `route.js`, `voice.js`, `api.js` 구현 → 통과 확인** — Expected: 세 스크립트 모두 `… all checks passed`
- [ ] **Step 4: 화면 미리보기** — `npm run mobile:dev` 화면을 폰 크기(375×812)로 캡처해 사용자에게 보여 주고 승인받는다. 승인 전엔 Step 5로 가지 않는다.
- [ ] **Step 5: 화면 구현** — `Phone.jsx`: 로그인 → Firestore 구독(오늘 일정·오늘 할 일, 노트북 `todayTodos`와 같은 기준) → 마이크 버튼 `listenOnce` → `route` → 추가·삭제는 Firestore 함수로 실행 후 짧은 확인 문장(노트북 `handle()` 문구 재사용, 앞에 `[happy]`) / chat은 `chat()` 스트림을 문장마다 `voice()`로 미리 요청해 순서대로 재생, 말풍선엔 `stripCues`. `manifest.webmanifest`: name `CRONOS`, display `standalone`, background·theme `#05080f`, icon은 `build/icon.png`(512)을 `mobile/public/icon-512.png`로 복사해 사용.
- [ ] **Step 6: 브라우저 확인** — `npx vercel dev`(서버 함수까지 로컬에서) 화면을 폰 크기로 열고: 로그인 → 일정·할 일이 노트북과 같음, 글 입력칸에 "테스트용 우유 사기 할 일 추가해줘" → 목록에 뜸 → "테스트용 우유 사기 할 일 삭제해줘" → 사라짐, "오늘 좀 피곤하다" → 말풍선에 대괄호 없는 대답, 콘솔 오류 없음.
- [ ] **Step 7: Commit** — `git commit -m "feat(mobile): CRONOS phone app"`

### Task 7: Vercel 배포와 최종 확인

**Files:**
- Create: `vercel.json` — `{ "buildCommand": "npm run mobile:build", "outputDirectory": "dist-mobile" }` (`mobile/vite.config.js`의 `build.outDir`을 `../dist-mobile`로)
- Modify: `.gitignore`에 `dist-mobile`, `api/.env.local`, `.vercel`

- [ ] **Step 1: 사람 작업 안내** — 사용자: Vercel 가입·`npx vercel login`, Google AI Studio 무료 API 키 발급. 키는 사용자가 직접 `npx vercel env add`로 넣는다: `GEMINI_API_KEY`, `GEMINI_MODEL`, `FISH_API_KEY`, `FISH_VOICE_ID`, `FISH_TTS_MODEL`, `ALLOWED_UID`(= Task 2에서 확인한 uid), `FIREBASE_PROJECT_ID=cronos-3cf15`.
- [ ] **Step 2: 배포** — `npx vercel --prod` / Expected: 배포 주소 출력.
- [ ] **Step 3: 스펙 확인 기준 1~6 증명**
  1. 폰 크롬에서 주소 열고 이메일 로그인 → 노트북과 같은 일정·할 일 (사용자 확인 + 화면 캡처)
  2. 폰에서 "내일 오후 3시에 팀 회의 일정 추가해줘" → 노트북 CRONOS 화면에 바로 뜸(CDP로 확인), 지우기도 같음. 시험 데이터는 지움.
  3. 폰에서 "오늘 좀 피곤하다" → 감정 실은 대답이 Fish 목소리로 (사용자 확인)
  4. `curl -X POST <주소>/api/chat -d '{"text":"안녕"}'` → 401, `/api/tts`도 401
  5. 배포된 JS 파일을 받아 `FISH_API_KEY`·`GEMINI_API_KEY` 값(앞 8자)으로 검색 → 0건
  6. 노트북 CRONOS 재시작 → 같은 uid, 음성 호출·대화 모드·명령 정상(`cronos.log` "음성 대기 준비됨", 대화 모드 한 번)
- [ ] **Step 4: Commit & push** — `git add vercel.json .gitignore mobile/vite.config.js && git commit -m "chore: deploy CRONOS phone on Vercel"` → 사용자 확인 뒤 `git push`.
