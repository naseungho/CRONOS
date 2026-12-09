package com.cronos.phone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.content.ComponentName;
import android.media.AudioManager;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import java.util.ArrayList;

/**
 * "크로노스" while CRONOS is NOT on screen: listens with the screen on and opens the app on a call.
 * While the app is in front it pauses — MainActivity runs its own loop there, driven by the page.
 */
public class WakeService extends Service {
    static WakeService instance;
    static boolean appInFront;

    static boolean isCall(String t) {
        return t.matches("(?is).*(크\\s*로\\s*노|클로노스|그로노스|c?h?ronos).*");
    }

    /** something is playing: the audio stream, or (more reliable on Samsung) a media session that says PLAYING */
    static boolean mediaPlaying(Context c) {
        if (c.getSystemService(AudioManager.class).isMusicActive()) return true;
        try {
            for (MediaController m : c.getSystemService(MediaSessionManager.class).getActiveSessions(new ComponentName(c, MediaListener.class))) {
                PlaybackState st = m.getPlaybackState();
                if (st != null && st.getState() == PlaybackState.STATE_PLAYING) return true;
            }
        } catch (SecurityException ignored) {} // 알림 접근 off: only the stream check
        return false;
    }

    /** MainActivity tells us when it comes to the front or leaves */
    static void appVisible(boolean visible) {
        appInFront = visible;
        if (instance != null) instance.update();
    }

    final Handler main = new Handler(Looper.getMainLooper());
    final Runnable next = this::update;
    SpeechRecognizer recognizer;
    boolean listening;

    final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { update(); }
    };

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("wake", "크로노스 부르기", NotificationManager.IMPORTANCE_MIN));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "wake")
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("‘크로노스’라고 부르면 열려요")
                .setContentIntent(open)
                .setOngoing(true)
                .build();
        startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
        f.addAction(Intent.ACTION_SCREEN_OFF);
        registerReceiver(screen, f);
    }

    @Override public int onStartCommand(Intent i, int flags, int id) { update(); return START_NOT_STICKY; }

    @Override public void onDestroy() {
        stop();
        unregisterReceiver(screen);
        if (recognizer != null) recognizer.destroy();
        instance = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent i) { return null; }

    /** listen exactly when: app not in front and the screen is on */
    void update() {
        main.removeCallbacks(next);
        boolean want = !appInFront && getSystemService(PowerManager.class).isInteractive();
        if (!want) { stop(); return; }
        if (listening) return;
        // The speech service takes audio focus each time it starts, which pauses YouTube and music players —
        // so while something is playing we don't listen for "크로노스" and look again shortly.
        if (mediaPlaying(this)) { main.postDelayed(next, 2000); return; }
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onResults(Bundle b) {
                    listening = false;
                    ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String call = null;
                    if (r != null) for (String t : r) if (isCall(t)) { call = t; break; }
                    if (call != null && !appInFront) open(call);
                    else main.postDelayed(next, 100);
                }
                @Override public void onError(int error) {
                    listening = false;
                    // a stuck client (ERROR_CLIENT / BUSY / AUDIO) fails forever — start over with a new recognizer
                    boolean stuck = error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                            || error == SpeechRecognizer.ERROR_AUDIO;
                    if (stuck) { recognizer.destroy(); recognizer = null; }
                    main.postDelayed(next, stuck ? 1000 : 250);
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
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR");
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
        listening = true;
        recognizer.startListening(i);
    }

    void stop() {
        main.removeCallbacks(next);
        if (listening && recognizer != null) recognizer.cancel();
        listening = false;
    }

    // Opening over other apps needs '다른 앱 위에 표시' (Android blocks background activity starts otherwise)
    void open(String said) {
        startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra("wake", said));
    }
}
