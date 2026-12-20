package com.vihenmaxxing.apex.alarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import java.io.File;

/**
 * Plays the alarm until three maths questions are answered (RingActivity
 * sends ACTION_STOP) or it is snoozed. It is a foreground service, so the
 * system keeps it running with APEX closed or the phone locked, and its
 * notification carries a full-screen intent that opens the maths screen over
 * the lock screen. A ringing alarm stops by itself after 15 minutes and
 * leaves a "missed alarm" notification, so a phone left alone does not ring
 * until the battery is empty.
 */
public class AlarmService extends Service {
    public static final String ACTION_RING = "com.vihenmaxxing.apex.alarm.RING", ACTION_STOP = "com.vihenmaxxing.apex.alarm.STOP",
            ACTION_SNOOZE = "com.vihenmaxxing.apex.alarm.SNOOZE";
    static final String CHANNEL = "apex_alarm", CHANNEL_MISSED = "apex_alarm_missed";
    static final int NOTIF_ID = 7301, NOTIF_MISSED = 7302;
    static final long MAX_RING_MS = 15 * 60 * 1000L;

    /** The alarm ringing right now (-1 when none). Read by RingActivity. */
    static volatile int ringingId = -1;

    private MediaPlayer player;
    private Vibrator vibrator;
    private PowerManager.WakeLock wake;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private float volume = 1f;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) { stopRinging(); stopSelf(); return START_NOT_STICKY; }
        if (ACTION_SNOOZE.equals(action)) {
            Alarm a = AlarmStore.get(this, ringingId);
            if (a != null && a.snoozeMinutes > 0 && a.snoozesUsed < a.maxSnoozes) AlarmScheduler.snooze(this, a, a.snoozeMinutes);
            stopRinging(); stopSelf(); return START_NOT_STICKY;
        }
        int id = intent == null ? -1 : intent.getIntExtra(AlarmScheduler.EXTRA_ID, -1);
        Alarm a = id == AlarmScheduler.TEST_ID ? AlarmScheduler.testAlarm(this) : AlarmStore.get(this, id);
        if (a == null) { stopSelf(); return START_NOT_STICKY; }
        if (ringingId != -1 && ringingId != id) stopRinging();          // a new alarm replaces one still ringing
        ringingId = id;
        startInForeground(a);
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null && wake == null) { wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "apex:alarm"); wake.acquire(MAX_RING_MS + 60000); }
        play(a);
        if (a.vibrate) vibrate();
        handler.removeCallbacksAndMessages(null);
        if (a.gradual) rampVolume();
        handler.postDelayed(() -> { missed(a); stopRinging(); stopSelf(); }, MAX_RING_MS);
        /* Also open the maths screen directly; if Android blocks a background
           start, the full-screen notification opens it instead. */
        try { startActivity(RingActivity.intent(this, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Exception ignored) { }
        return START_STICKY;
    }

    private void channels(NotificationManager nm) {
        if (Build.VERSION.SDK_INT < 26 || nm == null) return;
        NotificationChannel ring = new NotificationChannel(CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH);
        ring.setDescription("APEX alarms. The sound plays from the alarm itself, not this notification.");
        ring.setSound(null, null); ring.enableVibration(false);
        ring.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ring);
        NotificationChannel missed = new NotificationChannel(CHANNEL_MISSED, "Missed alarms", NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(missed);
    }

    private void startInForeground(Alarm a) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        channels(nm);
        PendingIntent full = PendingIntent.getActivity(this, a.id, RingActivity.intent(this, a.id),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
         .setContentTitle(a.label.isEmpty() ? "APEX alarm" : a.label)
         .setContentText("Answer three questions to stop the alarm.")
         .setCategory(Notification.CATEGORY_ALARM)
         .setOngoing(true).setAutoCancel(false)
         .setContentIntent(full).setFullScreenIntent(full, true)
         .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_MAX);
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 34) {
            /* Alarm apps with the exact-alarm permission may use the
               "system exempted" type; otherwise "media playback". */
            int type = AlarmScheduler.canScheduleExact(this) ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            startForeground(NOTIF_ID, n, type);
        } else if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(NOTIF_ID, n);
    }

    static Uri soundUri(Context c, String sound) {
        if (sound != null && sound.startsWith("raw:")) {
            int res = c.getResources().getIdentifier(sound.substring(4), "raw", c.getPackageName());
            if (res != 0) return Uri.parse("android.resource://" + c.getPackageName() + "/" + res);
        }
        if (sound != null && sound.startsWith("file:")) {
            File f = new File(new File(c.getFilesDir(), "alarm-sounds"), new File(sound.substring(5)).getName());
            if (f.exists()) return Uri.fromFile(f);
        }
        if (sound != null && sound.startsWith("content://")) return Uri.parse(sound);
        Uri u = RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_ALARM);
        if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        return u;
    }
    static Uri fallbackUri(Context c) {
        int res = c.getResources().getIdentifier("apex_pulse", "raw", c.getPackageName());
        return res != 0 ? Uri.parse("android.resource://" + c.getPackageName() + "/" + res) : RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    }

    private void play(Alarm a) {
        stopPlayer();
        volume = a.gradual ? 0.12f : 1f;
        for (Uri u : new Uri[] { soundUri(this, a.sound), fallbackUri(this) }) {
            if (u == null) continue;
            try {
                MediaPlayer p = new MediaPlayer();
                p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
                p.setDataSource(this, u);
                p.setLooping(true);
                p.prepare();
                p.setVolume(volume, volume);
                p.start();
                player = p;
                return;
            } catch (Exception e) { /* a deleted or unreadable sound: fall back to APEX's own tone */ }
        }
    }
    private void rampVolume() {
        handler.postDelayed(new Runnable() {
            @Override public void run() {
                if (player == null) return;
                volume = Math.min(1f, volume + 0.08f);
                try { player.setVolume(volume, volume); } catch (Exception ignored) { }
                if (volume < 1f) handler.postDelayed(this, 2500);
            }
        }, 2500);
    }
    private void vibrate() {
        vibrator = Build.VERSION.SDK_INT >= 31 ? ((VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE)).getDefaultVibrator()
                                               : (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        long[] pattern = { 0, 700, 500, 700, 1200 };
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, 1));
        else vibrator.vibrate(pattern, 1);
    }
    private void missed(Alarm a) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        channels(nm);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_MISSED) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Missed alarm")
         .setContentText((a.label.isEmpty() ? "Your APEX alarm" : a.label) + " rang for 15 minutes and stopped.").setAutoCancel(true);
        nm.notify(NOTIF_MISSED, b.build());
    }
    private void stopPlayer() {
        if (player != null) { try { player.stop(); } catch (Exception ignored) { } player.release(); player = null; }
    }
    private void stopRinging() {
        handler.removeCallbacksAndMessages(null);
        stopPlayer();
        if (vibrator != null) { vibrator.cancel(); vibrator = null; }
        if (wake != null && wake.isHeld()) wake.release();
        wake = null;
        ringingId = -1;
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
    }
    @Override public void onDestroy() { stopRinging(); super.onDestroy(); }
}
