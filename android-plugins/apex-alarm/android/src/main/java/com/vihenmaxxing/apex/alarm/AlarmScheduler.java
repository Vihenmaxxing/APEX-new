package com.vihenmaxxing.apex.alarm;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.TimeZone;

/**
 * Schedules alarms with AlarmManager.setAlarmClock: exact, allowed to fire
 * in Doze, and shown to the system as an alarm clock (the alarm icon in the
 * status bar). On Android 12+ that needs the "Alarms & reminders" permission;
 * without it APEX falls back to setAndAllowWhileIdle, which Android may delay
 * by several minutes, and Settings → Alarm says so.
 */
public final class AlarmScheduler {
    static final String EXTRA_ID = "apex_alarm_id", EXTRA_SNOOZE = "apex_alarm_snooze", EXTRA_TEST = "apex_alarm_test";
    /** A test alarm ("ring in 10 seconds" in Settings) uses this id and is not stored in the alarm list. */
    public static final int TEST_ID = 999999;
    private static final String TEST_PREFS = "apex_alarm_test";
    private AlarmScheduler() {}

    public static void scheduleTest(Context c, Alarm template, int seconds) {
        template.id = TEST_ID; template.days = 0; template.enabled = true; template.snoozeMinutes = 0;
        if (template.label.isEmpty()) template.label = "Test alarm";
        c.getSharedPreferences(TEST_PREFS, Context.MODE_PRIVATE).edit().putString("alarm", template.toJson().toString()).commit();
        setAt(c, System.currentTimeMillis() + Math.max(5, Math.min(seconds, 120)) * 1000L, fireIntent(c, TEST_ID, false));
    }
    public static Alarm testAlarm(Context c) {
        try { return Alarm.fromJson(new org.json.JSONObject(c.getSharedPreferences(TEST_PREFS, Context.MODE_PRIVATE).getString("alarm", "{}"))); }
        catch (org.json.JSONException e) { return null; }
    }

    public static boolean canScheduleExact(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    private static PendingIntent fireIntent(Context c, int id, boolean snooze) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction("com.vihenmaxxing.apex.alarm.FIRE." + id + (snooze ? ".snooze" : ""));
        i.putExtra(EXTRA_ID, id); i.putExtra(EXTRA_SNOOZE, snooze);
        return PendingIntent.getBroadcast(c, id * 2 + (snooze ? 1 : 0), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private static PendingIntent showIntent(Context c) {
        Intent launch = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (launch == null) launch = new Intent();
        return PendingIntent.getActivity(c, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private static void setAt(Context c, long at, PendingIntent op) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        if (canScheduleExact(c)) am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, showIntent(c)), op);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, op);
    }

    /** (Re)schedules one alarm and stores its next time. Returns it. */
    public static Alarm schedule(Context c, Alarm a) {
        cancel(c, a.id);
        if (a.enabled) {
            a.nextAt = AlarmTime.nextTrigger(System.currentTimeMillis(), TimeZone.getDefault(), a.hour, a.minute, a.days);
            a.snoozesUsed = 0;
            setAt(c, a.nextAt, fireIntent(c, a.id, false));
        } else a.nextAt = 0;
        AlarmStore.put(c, a);
        return a;
    }
    public static void cancel(Context c, int id) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(fireIntent(c, id, false));
        am.cancel(fireIntent(c, id, true));
    }
    public static void snooze(Context c, Alarm a, int minutes) {
        a.snoozesUsed++;
        AlarmStore.put(c, a);
        setAt(c, System.currentTimeMillis() + minutes * 60000L, fireIntent(c, a.id, true));
    }
    /** After a reboot, a clock or timezone change, or an app update. */
    public static void rescheduleAll(Context c) {
        for (Alarm a : AlarmStore.all(c)) if (a.enabled) schedule(c, a);
    }
}
