package com.cronos.phone;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.ContentUris;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.os.Environment;
import android.provider.MediaStore;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.media.AudioManager;
import android.os.Bundle;
import android.view.KeyEvent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * The deployed CRONOS phone site in a WebView, plus a `CronosAndroid` bridge for what a web page can't do:
 * the phone's own now-playing media (title, app, cover, play/pause/next), Android speech recognition,
 * the file picker, and opening other apps' links.
 * Events go back to the page as window.__cronosHeard(text) and window.__cronosMedia(json).
 */
public class MainActivity extends Activity {
    static final String HOST = "cronos-phone.vercel.app";
    static final int REQ_FILE = 1, REQ_MIC = 2, REQ_WAKE = 3;

    WebView web;
    ValueCallback<Uri[]> fileCallback;
    SpeechRecognizer recognizer;
    // "크로노스" while the app is open: back-to-back recognizer sessions; the page turns it off while busy or speaking
    boolean wakeOn, waking, resumed, micRetry;
    String pendingWake; // "크로노스…" heard by WakeService while the app was closed; the page takes it when idle
    final Handler main = new Handler(Looper.getMainLooper());
    final Runnable nextWake = this::startWake;
    MediaSessionManager sessions;
    MediaController current;
    List<MediaController> watched = new ArrayList<>(); // every session, so a change in any of them re-picks the box
    final MediaController.Callback onChange = new MediaController.Callback() {
        @Override public void onMetadataChanged(MediaMetadata m) { pushMedia(); }
        @Override public void onPlaybackStateChanged(PlaybackState s) { attachMedia(); } // stopped → pick another or empty the box
        @Override public void onSessionDestroyed() { attachMedia(); }
    };
    final MediaSessionManager.OnActiveSessionsChangedListener onSessions = list -> attachMedia();

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // CRONOS speaks its reply after the answer arrives, not on a tap
        web.addJavascriptInterface(new Bridge(), "CronosAndroid");
        web.setWebViewClient(new WebViewClient() {
            // stay on CRONOS; anything else (유튜브, 넷플릭스 …) opens in its own app or the browser
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try { startActivityForResult(p.createIntent(), REQ_FILE); } catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        sessions = (MediaSessionManager) getSystemService(MEDIA_SESSION_SERVICE);
        web.loadUrl("https://" + HOST + "/");
        takeIntent(getIntent());
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); takeIntent(i); }

    void takeIntent(Intent i) {
        String w = i == null ? null : i.getStringExtra("wake");
        if (w == null) return;
        i.removeExtra("wake");
        pendingWake = w;
        web.evaluateJavascript("window.__cronosCheckWake && window.__cronosCheckWake()", null);
    }

    /** background "크로노스": a microphone service may only be started while the app is on screen */
    void startWakeService() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return;
        startForegroundService(new Intent(this, WakeService.class));
        if (!Settings.canDrawOverlays(this) && !getPreferences(MODE_PRIVATE).getBoolean("askedOverlay", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("askedOverlay", true).apply();
            Toast.makeText(this, "CRONOS를 켜 주세요. ‘크로노스’라고 부르면 앱이 열려요.", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
        }
    }

    @Override protected void onResume() { super.onResume(); resumed = true; WakeService.appVisible(true); startWakeService(); attachMedia(); startWake(); } // 알림 접근 may have just been turned on

    @Override protected void onPause() { resumed = false; stopWake(); WakeService.appVisible(false); super.onPause(); } // another app or screen off: stop listening

    @Override protected void onDestroy() {
        if (recognizer != null) recognizer.destroy();
        try { sessions.removeOnActiveSessionsChangedListener(onSessions); } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req == REQ_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            fileCallback = null;
        }
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] granted) {
        boolean ok = granted.length > 0 && granted[0] == PackageManager.PERMISSION_GRANTED;
        if (ok) startWakeService();
        if (req == REQ_MIC) { if (ok) startListening(); else heard(null); }
        if (req == REQ_WAKE) { if (ok) startWake(); else wakeOn = false; }
    }

    // ── speech ──
    void ensureRecognizer() {
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onResults(Bundle b) {
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (!waking) { heard(r == null || r.isEmpty() ? "" : r.get(0)); return; }
                    waking = false;
                    String call = null;
                    if (r != null) for (String t : r) if (WakeService.isCall(t)) { call = t; break; }
                    if (call != null && wakeOn) {
                        wakeOn = false; // the page turns it back on when it's done
                        web.evaluateJavascript("window.__cronosWake && window.__cronosWake(" + JSONObject.quote(call) + ")", null);
                    } else main.postDelayed(nextWake, 100);
                }
                @Override public void onError(int error) {
                    // ERROR_CLIENT / BUSY / AUDIO: this recognizer got stuck (seen looping every 250ms, so the mic button
                    // failed at once) — throw it away and start again with a new one
                    boolean stuck = error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                            || error == SpeechRecognizer.ERROR_AUDIO;
                    if (stuck) resetRecognizer();
                    if (!waking) {
                        if (stuck && micRetry) { micRetry = false; main.postDelayed(MainActivity.this::startMic, 400); return; }
                        heard(""); return;
                    }
                    waking = false;
                    if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { wakeOn = false; return; }
                    main.postDelayed(nextWake, stuck ? 1000 : 250);
                }
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] bytes) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle b) {}
                @Override public void onEvent(int t, Bundle b) {}
            });
        }
    }

    Intent speechIntent() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR");
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5); // a call misheard in the first guess is often right in another
        return i;
    }

    /** the mic button: a fresh recognizer, after the "크로노스" one has let go of the microphone */
    void startListening() {
        main.removeCallbacks(nextWake);
        micRetry = true;
        boolean wasWaking = waking;
        waking = false;
        resetRecognizer(); // a cancelled wake session kept the mic a moment ("microphone unavailable") and could leave the client stuck
        main.postDelayed(this::startMic, wasWaking ? 400 : 0);
    }

    void startMic() { ensureRecognizer(); recognizer.startListening(speechIntent()); }

    void resetRecognizer() {
        if (recognizer != null) { recognizer.destroy(); recognizer = null; }
    }

    void startWake() {
        main.removeCallbacks(nextWake);
        if (!wakeOn || !resumed || waking) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_WAKE);
            return;
        }
        // The speech service takes audio focus each time it starts, which pauses YouTube and music players —
        // so while something is playing we don't listen for "크로노스" and look again shortly.
        if (WakeService.mediaPlaying(this)) { main.postDelayed(nextWake, 2000); return; }
        ensureRecognizer();
        waking = true;
        recognizer.startListening(speechIntent());
    }

    void stopWake() {
        main.removeCallbacks(nextWake);
        if (waking && recognizer != null) recognizer.cancel();
        waking = false;
    }

    /** text = what was heard ("" if nothing), null = no microphone permission */
    void heard(String text) {
        web.evaluateJavascript("window.__cronosHeard && window.__cronosHeard(" + (text == null ? "null" : JSONObject.quote(text)) + ")", null);
    }

    // ── media ──
    boolean mediaAccess() {
        String on = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return on != null && on.contains(new ComponentName(this, MediaListener.class).flattenToString());
    }

    void attachMedia() {
        if (!mediaAccess()) { pushMedia(); return; }
        ComponentName me = new ComponentName(this, MediaListener.class);
        try {
            sessions.removeOnActiveSessionsChangedListener(onSessions);
            sessions.addOnActiveSessionsChangedListener(onSessions, me);
            List<MediaController> list = sessions.getActiveSessions(me);
            MediaController pick = null;
            for (MediaController c : list) {
                PlaybackState st = c.getPlaybackState();
                if (st != null && st.getState() == PlaybackState.STATE_PLAYING) { pick = c; break; }
            }
            // nothing playing: Android lists sessions most-recently-played first — the app the buttons below reach too
            if (pick == null) for (MediaController c : list) if (live(c)) { pick = c; break; }
            for (MediaController c : watched) c.unregisterCallback(onChange);
            watched = list;
            for (MediaController c : watched) c.registerCallback(onChange);
            current = pick;
        } catch (SecurityException e) {
            current = null;
        }
        pushMedia();
    }

    /** playing or paused counts; an app that was left (stopped, ended, nothing loaded) does not — the box stays empty */
    static boolean live(MediaController c) {
        PlaybackState st = c.getPlaybackState();
        if (st == null || c.getMetadata() == null) return false;
        int s = st.getState();
        return s != PlaybackState.STATE_NONE && s != PlaybackState.STATE_STOPPED && s != PlaybackState.STATE_ERROR;
    }

    String mediaJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("access", mediaAccess());
            MediaController c = current;
            MediaMetadata m = c == null ? null : c.getMetadata();
            if (m == null || !live(c)) return o.toString();
            PlaybackState st = c.getPlaybackState();
            String app = c.getPackageName();
            try { app = getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(app, 0)).toString(); } catch (Exception ignored) {}
            JSONObject s = new JSONObject();
            s.put("title", nz(m.getString(MediaMetadata.METADATA_KEY_TITLE)));
            s.put("artist", nz(m.getString(MediaMetadata.METADATA_KEY_ARTIST)));
            s.put("service", app);
            s.put("playing", st != null && st.getState() == PlaybackState.STATE_PLAYING);
            Bitmap art = m.getBitmap(MediaMetadata.METADATA_KEY_ART);
            if (art == null) art = m.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
            if (art == null) art = m.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
            if (art != null) s.put("thumb", thumb(art));
            o.put("session", s);
            return o.toString();
        } catch (Exception e) {
            return "{\"access\":false}";
        }
    }

    void pushMedia() {
        String json = mediaJson();
        runOnUiThread(() -> web.evaluateJavascript("window.__cronosMedia && window.__cronosMedia(" + json + ")", null));
    }

    // spoken name → app label: exact first, then one containing the other; a few nicknames
    static String norm(String s) { return s.toLowerCase().replaceAll("[\\s._\\-()\\[\\]]+", ""); }
    static final String[][] ALIAS = {
        { "카톡", "카카오톡" }, { "유튜브", "youtube" }, { "유튜브뮤직", "youtubemusic" }, { "크롬", "chrome" },
        { "인스타", "instagram" }, { "인스타그램", "instagram" }, { "넷플릭스", "netflix" }, { "지메일", "gmail" },
        { "구글맵", "지도" }, { "플레이스토어", "playstore" }, { "스포티파이", "spotify" }, { "틱톡", "tiktok" }, { "트위치", "twitch" },
    };
    ResolveInfo findApp(String spoken) {
        String want = norm(spoken);
        for (String[] a : ALIAS) if (a[0].equals(want)) want = a[1];
        List<ResolveInfo> apps = getPackageManager().queryIntentActivities(
                new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0);
        ResolveInfo part = null, sound = null;
        for (ResolveInfo r : apps) {
            String label = norm(r.loadLabel(getPackageManager()).toString());
            if (label.isEmpty() || r.activityInfo.packageName.equals(getPackageName())) continue;
            if (label.equals(want)) return r;
            if (sound == null && AppNames.soundsLike(want, label)) sound = r; // "넷플릭스" for Netflix
            if (part == null && (label.contains(want) || (want.length() >= 2 && want.contains(label)))) part = r;
        }
        return sound != null ? sound : part;
    }

    /** newest file whose name contains the spoken name (with or without spaces): {id, name, mime} */
    String[] findFile(String spoken) {
        String[] cols = { MediaStore.Files.FileColumns._ID, MediaStore.Files.FileColumns.DISPLAY_NAME, MediaStore.Files.FileColumns.MIME_TYPE };
        String sel = "(" + MediaStore.Files.FileColumns.DISPLAY_NAME + " LIKE ? OR " + MediaStore.Files.FileColumns.DISPLAY_NAME + " LIKE ?) AND "
                + MediaStore.Files.FileColumns.MIME_TYPE + " IS NOT NULL";
        String[] args = { "%" + spoken.trim() + "%", "%" + spoken.replaceAll("\\s+", "") + "%" };
        try (Cursor c = getContentResolver().query(MediaStore.Files.getContentUri("external"), cols, sel, args,
                MediaStore.Files.FileColumns.DATE_MODIFIED + " DESC")) {
            if (c == null || !c.moveToFirst()) return null;
            return new String[] { c.getString(0), c.getString(1), c.getString(2) };
        }
    }

    static String nz(String s) { return s == null ? "" : s; }

    static String thumb(Bitmap b) {
        float k = 192f / Math.max(b.getWidth(), b.getHeight());
        Bitmap small = k < 1 ? Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), true) : b;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        small.compress(Bitmap.CompressFormat.JPEG, 80, out);
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    /** window.CronosAndroid — called from the page on a background thread */
    class Bridge {
        @JavascriptInterface public void listen() {
            runOnUiThread(() -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startListening();
                else requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_MIC);
            });
        }
        /** the page calls this whenever it's idle; wake() stops when a call is heard, the app pauses, or stopWake() */
        @JavascriptInterface public void wake(boolean on) {
            runOnUiThread(() -> { wakeOn = on; if (on) startWake(); else stopWake(); });
        }
        /** what WakeService heard before the app opened, once */
        @JavascriptInterface public String takeWake() {
            String w = pendingWake; pendingWake = null; return w;
        }
        /** "카톡 열어줘" / "기획안 파일 열어줘": the best matching app, else (or for want=file) the newest matching file */
        @JavascriptInterface public String open(String name, String want) {
            try {
                JSONObject o = new JSONObject();
                if (!"file".equals(want)) {
                    ResolveInfo app = findApp(name);
                    if (app != null) {
                        Intent i = getPackageManager().getLaunchIntentForPackage(app.activityInfo.packageName);
                        if (i != null) {
                            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                            return o.put("ok", true).put("kind", "app").put("name", app.loadLabel(getPackageManager())).toString();
                        }
                    }
                }
                if (!Environment.isExternalStorageManager()) { // 모든 파일 접근: needed to see documents, not just photos
                    runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()))));
                    return o.put("ok", false).put("needFiles", true).toString();
                }
                String[] f = findFile(name);
                if (f == null) return o.put("ok", false).toString();
                Uri uri = ContentUris.withAppendedId(MediaStore.Files.getContentUri("external"), Long.parseLong(f[0]));
                Intent v = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, f[2])
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(Intent.createChooser(v, f[1]).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return o.put("ok", true).put("kind", "file").put("name", f[1]).toString();
            } catch (Exception e) {
                return "{\"ok\":false}";
            }
        }
        @JavascriptInterface public void stopListening() { runOnUiThread(() -> { if (recognizer != null) recognizer.stopListening(); }); }
        // the box opening re-reads the sessions: right after an install Android refuses them until it binds 알림 접근 again
        @JavascriptInterface public String nowPlaying() { runOnUiThread(MainActivity.this::attachMedia); return mediaJson(); }
        @JavascriptInterface public void openMediaAccess() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        }
        // ⏮ ⏯ ⏭ go out like a headset's buttons: Android hands them to the app the user last played (YouTube in its small
        // window), where a controller picked by us could land on another, paused music app
        @JavascriptInterface public void media(String action) {
            // YouTube offers no '이전' (its actions lack SKIP_TO_PREVIOUS), so ⏮ there means 처음부터 다시
            MediaController c = current;
            PlaybackState st = c == null ? null : c.getPlaybackState();
            if ("prev".equals(action) && st != null && (st.getActions() & PlaybackState.ACTION_SKIP_TO_PREVIOUS) == 0) {
                c.getTransportControls().seekTo(0);
                return;
            }
            int key = "next".equals(action) ? KeyEvent.KEYCODE_MEDIA_NEXT
                    : "prev".equals(action) ? KeyEvent.KEYCODE_MEDIA_PREVIOUS : KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
            AudioManager audio = getSystemService(AudioManager.class);
            audio.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, key));
            audio.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, key));
        }
    }
}
