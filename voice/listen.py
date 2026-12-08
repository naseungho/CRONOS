"""CRONOS 상시 음성 대기 — Electron 메인 프로세스가 자식 프로세스로 띄운다.

마이크를 계속 듣다가 말소리 덩어리(발화)가 끝날 때마다 로컬 Whisper 로 받아 적는다.
"크로노스" 로 시작하면 깨어나고, 뒤에 붙은 말은 바로 명령으로 넘긴다.
인식은 전부 이 PC 안에서 끝난다 (녹음 파일도, 서버 전송도 없다).

stdout: 한 줄에 JSON 하나  {"type": "ready" | "wake" | "command" | "heard" | "timeout" | "error", ...}
stdin : 한 줄에 명령 하나  arm (호출어 없이 바로 명령 받기) | disarm | mute | unmute (CRONOS 가 말하는 동안)
        | pause | resume (트레이에서 음성 대기 끄기)
"""
import collections, json, os, queue, re, sys, threading, time

import numpy as np
import sounddevice as sd
from faster_whisper import WhisperModel

RATE = 16000
BLOCK = 480                          # 30 ms
PRE_ROLL = 10                        # 말 시작 직전 300 ms 도 붙인다 (첫 음절이 잘리지 않게)
END_SILENCE = 25                     # 750 ms 조용하면 발화 끝
MAX_BLOCKS = 400                     # 12 s 넘으면 끊는다
# 말소리 판정 최저선. 노트북 내장 마이크는 조용할 때 RMS 40 안팎, 말소리 150~2000 정도.
# 너무 안 들으면 낮추고, 잡음에 자꾸 반응하면 올린다 (.env 의 VOICE_MIN_RMS)
MIN_RMS = int(os.environ.get("VOICE_MIN_RMS", "110"))  # ponytail: 에너지 기반 VAD. 시끄러운 곳이면 silero VAD 로
ARM_SECONDS = 8                      # "크로노스" 만 부른 뒤 명령을 기다리는 시간

# Whisper 가 흔히 적는 "크로노스" 변형. 앞부분에서만 찾는다 (문장 중간의 우연한 일치는 무시)
# 여러 번 부른 것("크로노스. 크로노스.")도 한 번으로 본다
WAKE = re.compile(r"^(?:\W*(?:크로노스|크로노즈|크로노|클로노스|그로노스)(?:야|아)?\W*)+")
# The wake word is the only hint. Longer hints got copied verbatim: with a real voice, "크로노스" came out as
# "2시 30분, 10월 20일, 일정, 할 일." (the old hint) and every call was lost (2026-10-28). Hangul hours like "세 시"
# are turned into "3시" by src/commands.js, so no number example is needed here.
PROMPT = "크로노스."


sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

# VOICE_DEBUG=1 이면 소리 크기와 받아 적은 내용을 voice/debug.log 에 남긴다 (못 알아들을 때 원인 찾기)
DEBUG = os.environ.get("VOICE_DEBUG") == "1"
DBGLOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "debug.log")


def dbg(*a):
    if DEBUG:
        with open(DBGLOG, "a", encoding="utf-8") as f:
            print(time.strftime("%H:%M:%S"), *a, file=f)


def emit(kind, **kw):
    print(json.dumps({"type": kind, **kw}, ensure_ascii=False), flush=True)


state = {"armed_until": 0.0, "muted": False, "paused": False}


def read_stdin():
    for line in sys.stdin:
        cmd = line.strip()
        if cmd.startswith("arm"):                          # "arm" or "arm <seconds>" (대화 모드 listens longer)
            parts = cmd.split()
            state["arm_secs"] = float(parts[1]) if len(parts) > 1 else ARM_SECONDS
            state["armed_until"] = time.time() + state["arm_secs"]
        elif cmd == "disarm":
            state["armed_until"] = 0.0
        elif cmd in ("mute", "pause"):
            state["muted" if cmd == "mute" else "paused"] = True
        elif cmd in ("unmute", "resume"):
            state["muted" if cmd == "unmute" else "paused"] = False
            if cmd == "unmute" and state["armed_until"]:   # 대답이 끝난 뒤부터 다시 센다
                state["armed_until"] = time.time() + state.get("arm_secs", ARM_SECONDS)
    os._exit(0)                                            # Electron 이 꺼지면 stdin 이 닫힌다


# 5 candidates instead of 1: fewer misheard commands (measured on test commands: 23% → 17% wrong characters on small)
BEAM = int(os.environ.get("WHISPER_BEAM", "5"))


def transcribe(model, frames):
    audio = np.frombuffer(b"".join(frames), np.int16).astype(np.float32) / 32768
    segs, _ = model.transcribe(audio, language="ko", beam_size=BEAM, vad_filter=False,
                               condition_on_previous_text=False, initial_prompt=PROMPT)
    segs = list(segs)
    wav = ""
    if DEBUG:                                              # 최근 발화 5개를 debug-0..4.wav 로 돌려 가며 남긴다
        import wave
        slot = state.setdefault("wav_slot", 0)
        state["wav_slot"] = (slot + 1) % 5
        wav = f"debug-{slot}.wav"
        with wave.open(os.path.join(os.path.dirname(DBGLOG), wav), "wb") as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(RATE), w.writeframes(b"".join(frames))
    dbg(f"발화 {len(frames) * BLOCK / RATE:.1f}s {wav} ->", [(s.text, round(s.no_speech_prob, 2), round(s.avg_logprob, 2)) for s in segs])
    # 잡음에 지어낸 문장("시청해 주셔서 감사합니다" 류) 거르기 — Whisper 자체 기준과 같다:
    # 말소리 없음 확률이 높고 확신도도 낮을 때만 버린다
    keep = [s for s in segs if not (s.no_speech_prob > 0.6 and s.avg_logprob < -1.0)]
    # handle() needs these to tell a real "크로노스" from one Whisper made up out of noise or a TV
    state["model"], state["audio"] = model, audio
    state["last"] = {"secs": round(len(frames) * BLOCK / RATE, 2), "nsp": round(max((s.no_speech_prob for s in keep), default=1.0), 2),
                     "lp": round(min((s.avg_logprob for s in keep), default=-9.0), 2)}  # lp: Whisper's confidence, closer to 0 = surer
    return " ".join(s.text.strip() for s in keep).strip()


# A bare "크로노스" can be invented by Whisper (the hint biases it): seen as 1.2 s of noise with no_speech 0.70, and as a
# 10 s TV dialogue transcribed to just "크로노스." (2026-10-28, the window kept popping up). Someone calling takes ~1 s.
# small model, 2026-10-29: real calls had nsp 0.04-0.15 but lasted 3.7-4.6 s (background sound keeps the clip open);
# invented ones had nsp 0.45-0.76, so nsp still drops those (when the model reports it).
WAKE_MAX_NO_SPEECH = 0.35


# The small model also invents "크로노스는" (nsp 0.51-0.69, 3.6-12 s of TV): the leftover particle used to pass as a command
# and skip this check. Now every wake goes through it.
PARTICLE = re.compile(r"(?:은|는|이|가|을|를|도|요)?\W*")


# large-v3-turbo (2026-12-04) reports no_speech 0.0 for everything, and its confidence alone can't sort calls either:
# the user's real calls ranged -0.3..-1.08 (so the first call was often dropped), while "크로노스" made up from noise
# (every midnight when 오늘 하루 숨기기 ended) sat at -0.77..-0.94. So a call heard this surely passes at once, however
# long the clip ("크로노스. 크로노스. 크로노스." in a 12 s clip, lp -0.27), and a less sure one is transcribed again
# WITHOUT the "크로노스." hint: a real call still comes out as 크로노스, a made-up one as something else
# (2026-12-08: the user's calls and the test voice stayed 크로노스; noise, a click and TV turned into "감사합니다.").
WAKE_SURE_LOGPROB = -0.5


def heard_without_hint():
    segs, _ = state["model"].transcribe(state["audio"], language="ko", beam_size=BEAM, vad_filter=False,
                                        condition_on_previous_text=False)
    text = " ".join(s.text.strip() for s in segs).strip()
    dbg("힌트 없이 다시:", repr(text))
    return bool(WAKE.match(text))


def believable_wake():
    last = state.get("last", {})
    if last.get("nsp", 1.0) >= WAKE_MAX_NO_SPEECH:
        return False
    if last.get("lp", -9.0) > WAKE_SURE_LOGPROB:
        return True
    return "audio" in state and heard_without_hint()


def handle(text):
    if not text:
        return
    m = WAKE.match(text)
    armed = time.time() < state["armed_until"]
    if m:
        cmd = text[m.end():].strip()
        if PARTICLE.fullmatch(cmd):
            cmd = ""
        if not believable_wake():
            dbg("만들어진 '크로노스' 로 보고 무시:", state.get("last"))
            return
        state["arm_secs"] = ARM_SECONDS
        state["armed_until"] = 0.0 if cmd else time.time() + ARM_SECONDS
        # WAKE lines are what the thresholds above get tuned from: a real call is usually followed by
        # "호출 뒤 명령", a call made up from a video/TV by "호출 뒤 말 없음"
        dbg("WAKE 받아들임:", state.get("last"), repr(text))
        emit("command", text=cmd, t_end=state.get("t_end")) if cmd else emit("wake")
    elif armed:
        state["armed_until"] = 0.0
        dbg("호출 뒤 명령:", repr(text))
        emit("command", text=text, t_end=state.get("t_end"))
    else:
        emit("heard", text=text)                           # 화면에 "들림: …" 으로만 비춘다


def loop(model, blocks):
    """blocks: 30 ms 짜리 int16 바이트를 끝없이 내주는 이터러블 (마이크 또는 테스트용 WAV)"""
    pre, speech, quiet = [], [], 0
    # 주변 소음 수준 = 최근 3초 소리 크기의 하위 20%. 말하는 중에도 계속 잰다: 예전엔 조용할 때만 쟀더니
    # TV 가 계속 켜져 있으면 갱신이 멈춰서, 발화가 끝나지 않고 12초로 늘어져 진짜 호출이 버려졌다 (2026-12-04)
    recent = collections.deque(maxlen=100)
    floor = MIN_RMS / 3
    peak, n = 0.0, 0
    for block in blocks:
        n += 1
        if state["muted"] or state["paused"]:          # 자기 목소리·일시정지 중 소리는 버린다
            pre, speech, quiet = [], [], 0
            continue
        if state["armed_until"] and time.time() > state["armed_until"] and not speech:
            state["armed_until"] = 0.0
            dbg("호출 뒤 말 없음 (timeout)")
            emit("timeout")
        rms = float(np.sqrt(np.mean(np.frombuffer(block, np.int16).astype(np.float32) ** 2)))
        recent.append(rms)
        if len(recent) >= 30:
            floor = float(np.percentile(recent, 20))
        loud = rms > max(MIN_RMS, floor * 2.5)
        peak = max(peak, rms)
        if DEBUG and n % 167 == 0:                         # 5초마다 한 줄
            dbg(f"최대 {peak:.0f} / 소음 {floor:.0f} / 기준 {max(MIN_RMS, floor * 2.5):.0f}", "(음소거)" if state["muted"] else "")
            peak = 0.0
        if not speech:
            if loud:
                speech, quiet = pre + [block], 0
            else:
                pre = (pre + [block])[-PRE_ROLL:]
            continue
        speech.append(block)
        quiet = 0 if loud else quiet + 1
        if quiet >= END_SILENCE or len(speech) >= MAX_BLOCKS:
            if len(speech) - quiet > 8:                # 240 ms 넘는 소리만 (기침·딸깍 무시)
                # 받아 적는 동안 들어온 소리는 큐에 남아 있다가 이어서 처리된다
                # ("크로노스 … 내일 3시에 …" 처럼 잠깐 쉬고 이어 말해도 뒷말을 잃지 않는다)
                # when the speaker really stopped (before the END_SILENCE wait), for the 대화 속도 log in the app
                state["t_end"] = time.time() - quiet * BLOCK / RATE
                handle(transcribe(model, speech))
            pre, speech, quiet = [], [], 0


STALL_SECONDS = 3                    # 이만큼 소리가 안 들어오면 마이크가 끊긴 것 (절전 복귀·장치 분리)


def mic_blocks(q):
    """마이크 블록을 내준다. 스트림이 멈추면 끝내서 main() 이 다시 열게 한다."""
    while True:
        try:
            yield q.get(timeout=STALL_SECONDS)
        except queue.Empty:
            return


def load_model():
    """Whisper on the GPU when it can run there (RTX 4060: large-v3-turbo in well under a second), else the CPU.
    The CUDA DLLs come from pip (nvidia-cublas-cu12, nvidia-cudnn-cu12); Windows won't find them on its own."""
    name = os.environ.get("WHISPER_MODEL", "base")
    try:
        import nvidia
        for d in nvidia.__path__:
            for sub in ("cublas", "cudnn"):
                if os.path.isdir(p := os.path.join(d, sub, "bin")):
                    os.add_dll_directory(p)
                    os.environ["PATH"] = p + os.pathsep + os.environ["PATH"]
        model = WhisperModel(name, device="cuda", compute_type="float16")
        model.transcribe(np.zeros(RATE, np.float32), language="ko")  # fails here, not mid-command, if CUDA can't run
        dbg("음성 인식:", name, "GPU")
        return model
    except Exception as e:
        dbg("GPU 를 못 써서 CPU 로:", e)
        return WhisperModel(name, device="cpu", compute_type="int8")


def main():
    model = load_model()
    threading.Thread(target=read_stdin, daemon=True).start()
    warned = False
    # 절전에서 깨면 오디오 장치가 바뀌거나 스트림이 조용히 멈춘다. 부팅 직후엔 마이크가 아직 없을 수도 있다.
    # 어느 쪽이든 죽지 않고 장치 목록을 새로 읽어 다시 연다.
    while True:
        q = queue.Queue()
        try:
            with sd.RawInputStream(samplerate=RATE, blocksize=BLOCK, dtype="int16", channels=1,
                                   callback=lambda data, *_: q.put(bytes(data))):
                emit("ready")
                warned = False
                loop(model, mic_blocks(q))
            dbg("마이크 입력이 멈춤 - 다시 연결")
        except sd.PortAudioError as e:
            if not warned:                                 # 같은 오류로 화면을 도배하지 않는다
                emit("error", message=f"마이크를 열 수 없어요 ({e}). 다시 시도하는 중…")
                warned = True
            time.sleep(3)
        try:                                               # PortAudio 는 장치 목록을 시작할 때만 읽는다
            sd._terminate()
            sd._initialize()
        except Exception as e:
            dbg("장치 목록 새로고침 실패:", e)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        emit("error", message=f"{type(e).__name__}: {e}")
        raise
