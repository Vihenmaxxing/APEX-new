package com.vihenmaxxing.apex.alarm;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Alarms live natively, in the app's own SharedPreferences, so they ring and
 * survive restarts without the web view ever loading. They are per device and
 * are not synced to the cloud.
 */
public final class AlarmStore {
    private static final String PREFS = "apex_alarms", KEY = "alarms", RECENT = "recent_questions", NEXT_ID = "next_id";
    private AlarmStore() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    public static synchronized List<Alarm> all(Context c) {
        List<Alarm> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(prefs(c).getString(KEY, "[]"));
            for (int i = 0; i < a.length(); i++) out.add(Alarm.fromJson(a.getJSONObject(i)));
        } catch (JSONException e) { /* corrupt data: start empty rather than crash an alarm */ }
        return out;
    }
    public static synchronized Alarm get(Context c, int id) {
        for (Alarm a : all(c)) if (a.id == id) return a;
        return null;
    }
    public static synchronized Alarm put(Context c, Alarm alarm) {
        List<Alarm> list = all(c);
        if (alarm.id <= 0) { alarm.id = prefs(c).getInt(NEXT_ID, 1); prefs(c).edit().putInt(NEXT_ID, alarm.id + 1).apply(); }
        boolean replaced = false;
        for (int i = 0; i < list.size(); i++) if (list.get(i).id == alarm.id) { list.set(i, alarm); replaced = true; }
        if (!replaced) list.add(alarm);
        save(c, list);
        return alarm;
    }
    public static synchronized boolean remove(Context c, int id) {
        List<Alarm> list = all(c);
        boolean gone = false;                                   // (List.removeIf needs Android 7; APEX supports 6)
        for (java.util.Iterator<Alarm> it = list.iterator(); it.hasNext(); ) if (it.next().id == id) { it.remove(); gone = true; }
        if (gone) save(c, list);
        return gone;
    }
    private static void save(Context c, List<Alarm> list) {
        JSONArray a = new JSONArray();
        for (Alarm x : list) a.put(x.toJson());
        prefs(c).edit().putString(KEY, a.toString()).commit();   // commit: an alarm edit must not be lost if the app is killed
    }

    /** Keys of recently asked questions, newest last, at most 40. */
    public static synchronized List<String> recentQuestions(Context c) {
        List<String> out = new ArrayList<>();
        try { JSONArray a = new JSONArray(prefs(c).getString(RECENT, "[]")); for (int i = 0; i < a.length(); i++) out.add(a.getString(i)); }
        catch (JSONException ignored) { }
        return out;
    }
    public static synchronized void rememberQuestion(Context c, String key) {
        List<String> list = recentQuestions(c);
        list.remove(key); list.add(key);
        while (list.size() > 40) list.remove(0);
        prefs(c).edit().putString(RECENT, new JSONArray(list).toString()).apply();
    }
}
