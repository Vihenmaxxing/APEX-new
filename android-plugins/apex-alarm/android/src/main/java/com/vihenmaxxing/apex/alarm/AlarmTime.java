package com.vihenmaxxing.apex.alarm;

import java.util.Calendar;
import java.util.TimeZone;

/**
 * When an alarm next rings. Pure Java (no Android classes) so it can be unit
 * tested on any JVM, and Calendar-based so it works on Android 6+ (API 23)
 * without java.time desugaring.
 *
 * daysMask: bit 0 = Monday … bit 6 = Sunday. 0 means "once": the next time
 * the clock shows hour:minute.
 *
 * Daylight saving: if hour:minute does not exist that day (clocks jump
 * forward), Calendar moves it forward to the first valid minute, so the
 * alarm still rings that morning rather than being skipped. If it happens
 * twice (clocks go back), the alarm rings at the first one, once.
 */
public final class AlarmTime {
    private AlarmTime() {}

    /** Monday = 0 … Sunday = 6, from a Calendar.DAY_OF_WEEK value. */
    public static int dayIndex(int calendarDayOfWeek) {
        return (calendarDayOfWeek + 5) % 7;
    }

    public static long nextTrigger(long nowMillis, TimeZone tz, int hour, int minute, int daysMask) {
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) throw new IllegalArgumentException("bad time");
        int mask = daysMask & 0x7f;
        for (int offset = 0; offset <= 7; offset++) {
            Calendar c = Calendar.getInstance(tz);
            c.setTimeInMillis(nowMillis);
            c.add(Calendar.DAY_OF_YEAR, offset);
            c.set(Calendar.HOUR_OF_DAY, hour);
            c.set(Calendar.MINUTE, minute);
            c.set(Calendar.SECOND, 0);
            c.set(Calendar.MILLISECOND, 0);
            long t = c.getTimeInMillis();
            /* Clocks going back make some wall-clock times happen twice;
               Calendar may pick the later one. Ring at the first. */
            Calendar earlier = Calendar.getInstance(tz);
            earlier.setTimeInMillis(t - 3600000L);
            if (earlier.get(Calendar.HOUR_OF_DAY) == hour && earlier.get(Calendar.MINUTE) == minute && t - 3600000L > nowMillis) t -= 3600000L;
            if (t <= nowMillis) continue;
            if (mask == 0) return t;
            if ((mask & (1 << dayIndex(c.get(Calendar.DAY_OF_WEEK)))) != 0) return t;
        }
        throw new IllegalStateException("no trigger found");   // unreachable with a non-empty mask
    }
}
