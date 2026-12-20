package com.vihenmaxxing.apex.alarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Fired by AlarmManager. Starts the ringing service and books the next one. */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        int id = intent.getIntExtra(AlarmScheduler.EXTRA_ID, -1);
        boolean snooze = intent.getBooleanExtra(AlarmScheduler.EXTRA_SNOOZE, false);
        Alarm a = id == AlarmScheduler.TEST_ID ? AlarmScheduler.testAlarm(context) : AlarmStore.get(context, id);
        if (a == null || (!a.enabled && !snooze)) return;
        if (!snooze && id != AlarmScheduler.TEST_ID) {
            if (a.days == 0) { a.enabled = false; a.nextAt = 0; AlarmStore.put(context, a); }   // a one-off alarm switches itself off
            else AlarmScheduler.schedule(context, a);                                          // a repeating one books its next day
        }
        Intent ring = new Intent(context, AlarmService.class).setAction(AlarmService.ACTION_RING).putExtra(AlarmScheduler.EXTRA_ID, id);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(ring); else context.startService(ring);
    }
}
