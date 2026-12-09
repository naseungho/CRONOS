package com.cronos.phone;

import android.Manifest;
import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Bundle;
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
    static final int REQ_FILE = 1, REQ_MIC = 2;

    WebView web;
    ValueCallback<Uri[]> fileCallback;
    SpeechRecognizer recognizer;
    MediaSessionManager sessions;
    MediaController current;
    final MediaController.Callback onChange = new MediaController.Callback() {
        @Override public void onMetadataChanged(MediaMetadata m) { pushMedia(); }
        @Override public void onPlaybackStateChanged(PlaybackState s) { pushMedia(); }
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
    }

    @Override protected void onResume() { super.onResume(); attachMedia(); } // 알림 접근 may have just been turned on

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
        if (req != REQ_MIC) return;
        if (granted.length > 0 && granted[0] == PackageManager.PERMISSION_GRANTED) startListening();
        else heard(null);
    }

    // ── speech ──
    void startListening() {
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onResults(Bundle b) {
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    heard(r == null || r.isEmpty() ? "" : r.get(0));
                }
                @Override public void onError(int error) { heard(""); }
                @Override public void onReadyForSpeech(Bundle b) {}
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] bytes) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle b) {}
                @Override public void onEvent(int t, Bundle b) {}
            });
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR");
        recognizer.startListening(i);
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
            if (pick == null && !list.isEmpty()) pick = list.get(0);
            if (current != null) current.unregisterCallback(onChange);
            current = pick;
            if (current != null) current.registerCallback(onChange);
        } catch (SecurityException e) {
            current = null;
        }
        pushMedia();
    }

    String mediaJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("access", mediaAccess());
            MediaController c = current;
            MediaMetadata m = c == null ? null : c.getMetadata();
            if (m == null) return o.toString();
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
        @JavascriptInterface public void stopListening() { runOnUiThread(() -> { if (recognizer != null) recognizer.stopListening(); }); }
        @JavascriptInterface public String nowPlaying() { return mediaJson(); }
        @JavascriptInterface public void openMediaAccess() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        }
        @JavascriptInterface public void media(String action) {
            MediaController c = current;
            if (c == null) return;
            MediaController.TransportControls t = c.getTransportControls();
            PlaybackState st = c.getPlaybackState();
            boolean playing = st != null && st.getState() == PlaybackState.STATE_PLAYING;
            switch (action) {
                case "toggle": if (playing) t.pause(); else t.play(); break;
                case "next": t.skipToNext(); break;
                case "prev": t.skipToPrevious(); break;
            }
        }
    }
}
