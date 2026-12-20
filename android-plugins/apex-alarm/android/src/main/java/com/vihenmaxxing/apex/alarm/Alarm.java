package com.vihenmaxxing.apex.alarm;

import org.json.JSONException;
import org.json.JSONObject;

/** One alarm. Stored as JSON in SharedPreferences (AlarmStore). */
public final class Alarm {
    public int id;
    public String label = "";
    public int hour = 7, minute = 0;
    public int days = 0;                    // bit 0 = Monday … bit 6 = Sunday; 0 = once
    public boolean enabled = true;
    public String sound = "default";        // "default", "raw:apex_pulse", "raw:apex_rise", "file:<name>", or a content:// ringtone URI
    public String soundName = "Default alarm sound";
    public String difficulty = "medium";    // easy | medium | hard
    public boolean vibrate = true;
    public boolean gradual = true;          // volume rises over 30 s
    public int snoozeMinutes = 0;           // 0 = no snooze
    public int maxSnoozes = 2;
    public long nextAt = 0;                 // filled in by the scheduler
    public int snoozesUsed = 0;

    public JSONObject toJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("id", id); o.put("label", label); o.put("hour", hour); o.put("minute", minute); o.put("days", days);
            o.put("enabled", enabled); o.put("sound", sound); o.put("soundName", soundName); o.put("difficulty", difficulty);
            o.put("vibrate", vibrate); o.put("gradual", gradual); o.put("snoozeMinutes", snoozeMinutes); o.put("maxSnoozes", maxSnoozes);
            o.put("nextAt", nextAt); o.put("snoozesUsed", snoozesUsed);
        } catch (JSONException ignored) { }
        return o;
    }

    /** Reads and validates; anything out of range falls back to a safe value. */
    public static Alarm fromJson(JSONObject o) {
        Alarm a = new Alarm();
        a.id = o.optInt("id", 0);
        a.label = clip(o.optString("label", ""), 60);
        a.hour = clamp(o.optInt("hour", 7), 0, 23);
        a.minute = clamp(o.optInt("minute", 0), 0, 59);
        a.days = o.optInt("days", 0) & 0x7f;
        a.enabled = o.optBoolean("enabled", true);
        a.sound = clip(o.optString("sound", "default"), 500);
        a.soundName = clip(o.optString("soundName", "Default alarm sound"), 80);
        String d = o.optString("difficulty", "medium");
        a.difficulty = d.equals("easy") || d.equals("hard") ? d : "medium";
        a.vibrate = o.optBoolean("vibrate", true);
        a.gradual = o.optBoolean("gradual", true);
        a.snoozeMinutes = clamp(o.optInt("snoozeMinutes", 0), 0, 30);
        a.maxSnoozes = clamp(o.optInt("maxSnoozes", 2), 0, 5);
        a.nextAt = o.optLong("nextAt", 0);
        a.snoozesUsed = clamp(o.optInt("snoozesUsed", 0), 0, 5);
        return a;
    }
    static int clamp(int v, int lo, int hi) { return Math.max(lo, Math.min(hi, v)); }
    static String clip(String s, int n) { s = s == null ? "" : s.trim(); return s.length() > n ? s.substring(0, n) : s; }
}
