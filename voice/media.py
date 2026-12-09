"""CRONOS 미디어 감시 — Electron 메인 프로세스가 자식 프로세스로 띄운다.

Windows 가 모아 두는 미디어 세션(볼륨 키를 누르면 뜨는 그 미디어 컨트롤)을 읽는다.
브라우저의 유튜브·넷플릭스·티빙, 스포티파이, 미디어 플레이어 등이 여기에 제목·채널·썸네일·재생 위치를 알린다.

stdout: 바뀔 때만 한 줄  {"type": "media", "session": null | {...}}
stdin : toggle | play | pause | next | prev | seek <초>
"""
import asyncio, base64, ctypes, json, os, re, sys, threading, time
from ctypes import wintypes

from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager
from winrt.windows.storage.streams import Buffer, InputStreamOptions

POLL = 1.0
PLAYING, PAUSED = 4, 5                                     # GlobalSystemMediaTransportControlsSessionPlaybackStatus

# 창 제목·앱 이름에서 서비스를 알아본다 (Windows 는 URL 을 주지 않는다). 긴 이름부터.
SERVICES = [("youtube music", "YouTube Music"), ("youtube", "YouTube"), ("netflix", "넷플릭스"), ("넷플릭스", "넷플릭스"),
            ("tving", "티빙"), ("티빙", "티빙"), ("disney", "디즈니+"), ("디즈니", "디즈니+"), ("coupang", "쿠팡플레이"),
            ("쿠팡플레이", "쿠팡플레이"), ("wavve", "웨이브"), ("웨이브", "웨이브"), ("watcha", "왓챠"), ("왓챠", "왓챠"),
            ("laftel", "라프텔"), ("라프텔", "라프텔"), ("chzzk", "치지직"), ("치지직", "치지직"), ("twitch", "Twitch"),
            ("afreeca", "SOOP"), ("soop", "SOOP"), ("spotify", "Spotify"), ("melon", "멜론"), ("멜론", "멜론"),
            ("genie", "지니"), ("flo", "FLO"), ("apple music", "Apple Music"), ("soundcloud", "SoundCloud")]
APPS = {"chrome": "Chrome", "msedge": "Edge", "whale": "Whale", "firefox": "Firefox", "opera": "Opera", "brave": "Brave",
        "zunemusic": "미디어 플레이어", "zunevideo": "영화 및 TV", "vlc": "VLC", "potplayer": "팟플레이어"}

sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)


def emit(**kw):
    print(json.dumps({"type": "media", **kw}, ensure_ascii=False), flush=True)


def windows():
    """[(hwnd, 제목)] — 보이는 (최소화 포함) 최상위 창"""
    found = []
    user32 = ctypes.windll.user32

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        n = user32.GetWindowTextLengthW(hwnd)
        if n and user32.IsWindowVisible(hwnd):
            buf = ctypes.create_unicode_buffer(n + 1)
            user32.GetWindowTextW(hwnd, buf, n + 1)
            found.append((hwnd, buf.value))
        return True

    user32.EnumWindows(each, 0)
    return found


def window_titles():
    return [t for _, t in windows()]


def youtube_window(title):
    """이 영상을 띄운 유튜브 창: 제목에 영상 이름이 든 "… - YouTube" 탭, 아니면 유튜브 앱 창 ("YouTube")."""
    probe = title[:20].lower()
    wins = [(h, t) for h, t in windows() if "youtube" in t.lower()]
    return next((h for h, t in wins if probe and probe in t.lower()), None) or next((h for h, t in wins if t == "YouTube"), None)


def focus(hwnd):
    """창을 앞으로. Windows 는 다른 프로세스가 앞 창을 바꾸는 걸 막으니, 지금 앞 창의 입력 스레드에 잠깐 붙어서 바꾼다.
    (Alt 키 꼼수는 CRONOS 창을 메뉴 모드로 만들어 다음 클릭을 먹었다 → ⏭ 가 한 번만 됐다)"""
    user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
    fg = user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), None)
    me = kernel32.GetCurrentThreadId()
    joined = fg and fg != me and user32.AttachThreadInput(me, fg, True)
    user32.SetForegroundWindow(hwnd)
    user32.BringWindowToTop(hwnd)
    if joined:
        user32.AttachThreadInput(me, fg, False)


def youtube_next(hwnd):
    """크롬의 유튜브는 영상 한 편일 때 Windows 에 '다음' 을 열어 주지 않는다 → 그 창에 유튜브 단축키 Shift+N 을 보내고
    원래 창으로 돌아온다 (사용자가 고른 방식: 화면이 잠깐 유튜브로 바뀐다)."""
    user32 = ctypes.windll.user32
    VK_SHIFT, VK_N, UP = 0x10, 0x4E, 0x2
    back, was_min = user32.GetForegroundWindow(), user32.IsIconic(hwnd)
    if was_min:
        user32.ShowWindow(hwnd, 9)                         # SW_RESTORE
    focus(hwnd)
    time.sleep(0.25)
    if user32.GetForegroundWindow() == hwnd:               # 앞으로 못 가져왔으면 엉뚱한 창에 키를 보내지 않는다
        user32.keybd_event(VK_SHIFT, 0, 0, 0)
        user32.keybd_event(VK_N, 0, 0, 0)
        user32.keybd_event(VK_N, 0, UP, 0)
        user32.keybd_event(VK_SHIFT, 0, UP, 0)
        time.sleep(0.15)
    if was_min:
        user32.ShowWindow(hwnd, 6)                         # SW_MINIMIZE
    if back:
        focus(back)


SEEN = {}                                                  # (앱, 제목) → 알아낸 서비스. 다른 탭으로 옮겨도 유지


def service_of(app_id, title):
    """창 제목이 미디어 제목을 담고 있으면 (보이는 탭) 그 제목의 "- YouTube" 같은 꼬리로 판단, 아니면 앱 이름."""
    probe = title[:20].lower()
    hay = [t.lower() for t in window_titles() if probe and probe in t.lower()] + [app_id.lower()]
    for text in hay:
        for key, label in SERVICES:
            if key in text:
                if len(SEEN) > 200:
                    SEEN.clear()
                SEEN[(app_id, title)] = label
                return label
    if (app_id, title) in SEEN:                            # 탭이 가려져 지금은 안 보여도 같은 영상이면 그대로
        return SEEN[(app_id, title)]
    low = app_id.lower()
    return next((label for key, label in APPS.items() if key in low), app_id.split("!")[0].split("_")[0].removesuffix(".exe"))


async def thumbnail(props):
    if props.thumbnail is None:
        return None
    try:
        stream = await props.thumbnail.open_read_async()
        buf = Buffer(stream.size)
        await stream.read_async(buf, stream.size, InputStreamOptions.READ_AHEAD)
        return f"data:{stream.content_type or 'image/png'};base64,{base64.b64encode(bytes(buf)).decode()}"
    except Exception:
        return None                                        # 썸네일이 없어도 나머지는 보여 준다


def pick(mgr):
    """재생 중인 세션 우선, 없으면 Windows 가 '현재' 로 고른 세션 (일시정지된 것 포함)."""
    sessions = list(mgr.get_sessions())
    playing = [s for s in sessions if int(s.get_playback_info().playback_status) == PLAYING]
    return playing[0] if playing else mgr.get_current_session()


SUFFIX = re.compile(r"\s*[|\-–—·]\s*(?:" + "|".join(re.escape(k) for k, _ in SERVICES) + r")\s*$", re.I)


def clean_title(title):
    """"20화 … | TVING", "영상 - YouTube" → 사이트 이름 꼬리를 뗀다 (서비스는 따로 보여 준다)."""
    return SUFFIX.sub("", title).strip() or title


secs = lambda v: v.total_seconds() if hasattr(v, "total_seconds") else v / 10_000_000   # TimeSpan → 초


async def snapshot(session):
    if session is None:
        return None
    props = await session.try_get_media_properties_async()
    if not props or not props.title:
        return None
    info, tl = session.get_playback_info(), session.get_timeline_properties()
    c = info.controls
    updated = tl.last_updated_time
    return {
        "title": clean_title(props.title), "artist": props.artist or props.album_artist or "",
        "app": session.source_app_user_model_id, "service": service_of(session.source_app_user_model_id, props.title),
        "playing": int(info.playback_status) == PLAYING,
        "position": round(secs(tl.position), 1), "duration": round(secs(tl.end_time), 1),
        # 브라우저는 위치를 가끔만 알린다. 마지막 갱신 시각을 같이 주면 화면이 그 사이를 계산해 채운다
        "updatedAt": int(updated.timestamp() * 1000) if hasattr(updated, "timestamp") else int(time.time() * 1000),
        "canToggle": c.is_play_pause_toggle_enabled,
        "canPrev": c.is_previous_enabled or c.is_playback_position_enabled,   # 유튜브: '이전' 대신 처음부터
        "canNext": c.is_next_enabled or youtube_window(props.title) is not None,  # 유튜브 영상 한 편: Shift+N 으로
        "canSeek": c.is_playback_position_enabled and secs(tl.end_time) > 0,
    }


async def control(session, cmd):
    if session is None:
        return
    name, _, arg = cmd.partition(" ")
    if name == "toggle":
        await session.try_toggle_play_pause_async()
    elif name == "play":
        await session.try_play_async()
    elif name == "pause":
        await session.try_pause_async()
    elif name == "next":
        if session.get_playback_info().controls.is_next_enabled:
            await session.try_skip_next_async()
        else:
            props = await session.try_get_media_properties_async()
            hwnd = props and youtube_window(props.title)
            if hwnd:
                youtube_next(hwnd)
    elif name == "prev":
        if session.get_playback_info().controls.is_previous_enabled:
            await session.try_skip_previous_async()
        else:                                              # 유튜브는 '이전' 을 열어 주지 않는다 → 처음부터 다시
            await session.try_change_playback_position_async(0)
    elif name == "seek" and arg:
        await session.try_change_playback_position_async(int(float(arg) * 10_000_000))


async def main():
    mgr = await Manager.request_async()
    loop, cmds = asyncio.get_running_loop(), asyncio.Queue()

    def read_stdin():
        for line in sys.stdin:
            loop.call_soon_threadsafe(cmds.put_nowait, line.strip())
        os._exit(0)                                        # Electron 이 꺼지면 stdin 이 닫힌다
    threading.Thread(target=read_stdin, daemon=True).start()

    last, last_track = object(), None
    while True:
        try:
            cmd = await asyncio.wait_for(cmds.get(), POLL)
            await control(pick(mgr), cmd)
            await asyncio.sleep(0.3)                       # 앱이 상태를 반영할 틈
        except asyncio.TimeoutError:
            pass
        except Exception as e:                             # 제어 실패는 다음 갱신으로 드러난다
            print(f"control failed: {e}", file=sys.stderr)
        try:
            session = pick(mgr)
            state = await snapshot(session)
        except Exception as e:                             # 세션이 막 사라진 경우 등
            print(f"snapshot failed: {e}", file=sys.stderr)
            continue
        if state == last:
            continue
        last = state
        track = state and (state["app"], state["title"], state["artist"])
        if track != last_track:                            # 썸네일은 곡이 바뀔 때만 보낸다 (수십 KB)
            last_track = track
            emit(session=state and {**state, "thumb": await thumbnail(await session.try_get_media_properties_async())})
        else:
            emit(session=state)


if __name__ == "__main__":
    asyncio.run(main())
