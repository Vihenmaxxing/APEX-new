package com.vihenmaxxing.apex.alarm;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONException;

/**
 * The bridge between APEX's web pages and Android.
 *
 *   Alarms     list, save, remove, setEnabled, testAlarm, practice
 *   Status     status (exact alarms, notifications, full-screen, battery), requestNotifications, openSettings
 *   Sounds     pickSystemSound, importSound, preview, stopPreview
 *   Files      saveFile (to Downloads/APEX), openFile (in another app, e.g. a PDF viewer)
 *
 * In JavaScript:  Capacitor.registerPlugin("ApexAlarm")
 */
@CapacitorPlugin(name = "ApexAlarm", permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") })
public class ApexAlarmPlugin extends Plugin {
    private MediaPlayer preview;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private static JSObject json(Alarm a) {
        try { return new JSObject(a.toJson().toString()); } catch (JSONException e) { return new JSObject(); }
    }

    /* ---------- alarms ---------- */
    @PluginMethod
    public void list(PluginCall call) {
        JSArray arr = new JSArray();
        for (Alarm a : AlarmStore.all(getContext())) arr.put(json(a));
        JSObject r = new JSObject(); r.put("alarms", arr); r.put("exactAlarms", AlarmScheduler.canScheduleExact(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void save(PluginCall call) {
        JSObject o = call.getObject("alarm");
        if (o == null) { call.reject("No alarm given."); return; }
        Alarm a = Alarm.fromJson(o);
        if (a.id == AlarmScheduler.TEST_ID) a.id = 0;
        if (a.id > 0) { Alarm old = AlarmStore.get(getContext(), a.id); if (old == null) a.id = 0; }
        if (a.id <= 0) a = AlarmStore.put(getContext(), a);
        a = AlarmScheduler.schedule(getContext(), a);
        JSObject r = new JSObject(); r.put("alarm", json(a)); r.put("exact", AlarmScheduler.canScheduleExact(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        Integer id = call.getInt("id");
        if (id == null) { call.reject("No alarm id."); return; }
        AlarmScheduler.cancel(getContext(), id);
        JSObject r = new JSObject(); r.put("removed", AlarmStore.remove(getContext(), id));
        call.resolve(r);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Integer id = call.getInt("id");
        Alarm a = id == null ? null : AlarmStore.get(getContext(), id);
        if (a == null) { call.reject("That alarm no longer exists."); return; }
        a.enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        JSObject r = new JSObject(); r.put("alarm", json(AlarmScheduler.schedule(getContext(), a)));
        call.resolve(r);
    }

    @PluginMethod
    public void testAlarm(PluginCall call) {
        JSObject o = call.getObject("alarm", new JSObject());
        Alarm a = Alarm.fromJson(o);
        int seconds = call.getInt("seconds", 10);
        AlarmScheduler.scheduleTest(getContext(), a, seconds);
        JSObject r = new JSObject(); r.put("seconds", Math.max(5, Math.min(seconds, 120))); r.put("exact", AlarmScheduler.canScheduleExact(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void practice(PluginCall call) {
        Intent i = new Intent(getContext(), RingActivity.class).putExtra(RingActivity.EXTRA_PRACTICE, true)
                .putExtra(RingActivity.EXTRA_DIFFICULTY, call.getString("difficulty", "medium"));
        getActivity().startActivity(i);
        call.resolve();
    }

    /* ---------- status and permissions ---------- */
    private JSObject statusObject() {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("exactAlarms", AlarmScheduler.canScheduleExact(c));
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean notif = Build.VERSION.SDK_INT >= 33 ? getPermissionState("notifications") == PermissionState.GRANTED
                                                     : Build.VERSION.SDK_INT < 24 || nm == null || nm.areNotificationsEnabled();   // areNotificationsEnabled is API 24+
        r.put("notifications", notif);
        r.put("fullScreen", Build.VERSION.SDK_INT < 34 || (nm != null && nm.canUseFullScreenIntent()));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        r.put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("ringing", AlarmService.ringingId != -1);
        return r;
    }
    @PluginMethod public void status(PluginCall call) { call.resolve(statusObject()); }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) { call.resolve(statusObject()); return; }
        requestPermissionForAlias("notifications", call, "notificationsResult");
    }
    @PermissionCallback
    private void notificationsResult(PluginCall call) { call.resolve(statusObject()); }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String what = call.getString("what", "app");
        Uri pkg = Uri.parse("package:" + getContext().getPackageName());
        Intent i;
        if ("exact".equals(what) && Build.VERSION.SDK_INT >= 31) i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg);
        else if ("fullscreen".equals(what) && Build.VERSION.SDK_INT >= 34) i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg);
        else if ("battery".equals(what)) i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        else if ("notifications".equals(what) && Build.VERSION.SDK_INT >= 26)
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        else i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg);
        try { getActivity().startActivity(i); }
        catch (ActivityNotFoundException e) { getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)); }
        call.resolve();
    }

    /* ---------- sounds ---------- */
    @PluginMethod
    public void pickSystemSound(PluginCall call) {
        Intent i = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER)
                .putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALARM | RingtoneManager.TYPE_RINGTONE)
                .putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
                .putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
                .putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Alarm sound");
        startActivityForResult(call, i, "soundPicked");
    }
    @ActivityCallback
    private void soundPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) { call.reject("cancelled"); return; }
        Uri uri = Build.VERSION.SDK_INT >= 33 ? data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri.class)
                                              : data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
        JSObject r = new JSObject();
        if (uri == null || RingtoneManager.isDefault(uri)) { r.put("sound", "default"); r.put("soundName", "Default alarm sound"); call.resolve(r); return; }
        Ringtone rt = RingtoneManager.getRingtone(getContext(), uri);
        r.put("sound", uri.toString());
        r.put("soundName", rt != null ? rt.getTitle(getContext()) : "Phone sound");
        call.resolve(r);
    }

    @PluginMethod
    public void importSound(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*");
        startActivityForResult(call, i, "soundImported");
    }
    @ActivityCallback
    private void soundImported(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) { call.reject("cancelled"); return; }
        Uri src = data.getData();
        ContentResolver cr = getContext().getContentResolver();
        String display = "Your sound";
        long size = -1;
        try (Cursor c = cr.query(src, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), s = c.getColumnIndex(OpenableColumns.SIZE);
                if (n >= 0) display = c.getString(n);
                if (s >= 0) size = c.getLong(s);
            }
        } catch (Exception ignored) { }
        if (size > 15L * 1024 * 1024) { call.reject("That file is over 15 MB. Choose a shorter sound."); return; }
        /* A copy is kept in APEX's own storage, so the alarm still works if the
           original file is moved or the SD card is removed. */
        File dir = new File(getContext().getFilesDir(), "alarm-sounds");
        if (!dir.exists() && !dir.mkdirs()) { call.reject("Could not store the sound."); return; }
        String safe = display.replaceAll("[^A-Za-z0-9._-]", "_");
        if (safe.length() > 60) safe = safe.substring(safe.length() - 60);
        File out = new File(dir, System.currentTimeMillis() + "-" + safe);
        long copied = 0;
        try (InputStream in = cr.openInputStream(src); OutputStream os = new FileOutputStream(out)) {
            if (in == null) throw new Exception("unreadable");
            byte[] buf = new byte[64 * 1024]; int n;
            while ((n = in.read(buf)) > 0) { copied += n; if (copied > 15L * 1024 * 1024) throw new Exception("too large"); os.write(buf, 0, n); }
        } catch (Exception e) { out.delete(); call.reject("Could not read that file: " + e.getMessage()); return; }
        JSObject r = new JSObject(); r.put("sound", "file:" + out.getName()); r.put("soundName", display);
        call.resolve(r);
    }

    @PluginMethod
    public void preview(PluginCall call) {
        stopPreviewPlayer();
        Uri u = AlarmService.soundUri(getContext(), call.getString("sound", "default"));
        try {
            MediaPlayer p = new MediaPlayer();
            p.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            p.setDataSource(getContext(), u != null ? u : AlarmService.fallbackUri(getContext()));
            p.prepare(); p.setVolume(0.6f, 0.6f); p.start();
            preview = p;
            handler.postDelayed(this::stopPreviewPlayer, 6000);
            call.resolve();
        } catch (Exception e) { call.reject("That sound could not be played."); }
    }
    @PluginMethod public void stopPreview(PluginCall call) { stopPreviewPlayer(); call.resolve(); }
    private void stopPreviewPlayer() {
        handler.removeCallbacksAndMessages(null);
        if (preview != null) { try { preview.stop(); } catch (Exception ignored) { } preview.release(); preview = null; }
    }

    /* ---------- files: Android's web view cannot save downloads itself ---------- */
    private static String safeName(String name) {
        String n = name == null ? "apex-file" : name.replaceAll("[\\\\/:*?\"<>|]+", "-").trim();
        return n.isEmpty() ? "apex-file" : (n.length() > 120 ? n.substring(0, 120) : n);
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = safeName(call.getString("name")), mime = call.getString("mime", "application/octet-stream"), b64 = call.getString("data");
        if (b64 == null) { call.reject("Nothing to save."); return; }
        byte[] bytes;
        try { bytes = Base64.decode(b64, Base64.DEFAULT); } catch (IllegalArgumentException e) { call.reject("The file data was damaged."); return; }
        JSObject r = new JSObject();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/APEX");
                Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new Exception("no storage");
                try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) { if (os == null) throw new Exception("no storage"); os.write(bytes); }
                r.put("uri", uri.toString()); r.put("location", "Downloads/APEX/" + name);
            } else {
                File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) throw new Exception("no storage");
                File f = new File(dir, name);
                try (OutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                r.put("uri", Uri.fromFile(f).toString()); r.put("location", f.getAbsolutePath());
            }
            r.put("name", name); r.put("bytes", bytes.length);
            call.resolve(r);
        } catch (Exception e) { call.reject("Could not save the file: " + e.getMessage()); }
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String name = safeName(call.getString("name")), mime = call.getString("mime", "application/pdf"), b64 = call.getString("data");
        if (b64 == null) { call.reject("Nothing to open."); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "apex-open");
            if (!dir.exists() && !dir.mkdirs()) throw new Exception("no storage");
            File f = new File(dir, name);
            try (OutputStream os = new FileOutputStream(f)) { os.write(Base64.decode(b64, Base64.DEFAULT)); }
            /* The FileProvider declared by Capacitor's app template
               (${applicationId}.fileprovider, which shares the cache folder). */
            Uri uri = (Uri) Class.forName("androidx.core.content.FileProvider")
                    .getMethod("getUriForFile", Context.class, String.class, File.class)
                    .invoke(null, getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(view, "Open with"));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can open this file. Install a PDF viewer, or use Save a copy.");
        } catch (Exception e) {
            call.reject("Could not open the file: " + e.getMessage());
        }
    }

    @Override
    protected void handleOnDestroy() { stopPreviewPlayer(); super.handleOnDestroy(); }
}
