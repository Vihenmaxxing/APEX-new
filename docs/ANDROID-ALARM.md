# APEX 5.6 — Android alarm

The APEX alarm rings like a phone's own alarm clock: on time, with APEX
closed and the phone locked, and again after the phone restarts. It stops only
when three maths questions are answered correctly.

It is Android only. Windows, web browsers and iPhone show an explanation in
Settings → Alarm instead (see "Platforms" at the end).

---

## Building it

Nothing extra is needed. The alarm is a local Capacitor plugin in this repo
(`android-plugins/apex-alarm`), and `.github/workflows/android.yml` installs it
before creating the Android project:

```yaml
- name: Install the APEX alarm plugin (local, in this repo)
  run: npm install ./android-plugins/apex-alarm
```

`npx cap sync android` then adds the plugin's Java code and merges its
permissions, receivers, service and maths screen into the app's manifest. A
later step **fails the build** if the plugin was not picked up, so an APK
without the alarm can never be produced silently.

Run the workflow from **Actions → Build Android APK → Run workflow**, or push a
`v*` tag, and download `apex-android-apk` from the run.

To build on your own computer instead (Node 22, JDK 21 and the Android SDK):

```bash
npm init -y
npm install @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7
npm install ./android-plugins/apex-alarm
npx cap init "APEX" "com.vihenmaxxing.apex" --web-dir src
npx cap add android && npx cap sync android
cd android && ./gradlew assembleDebug
```

---

## First run on a phone: please check these

These could not be tested here: this environment cannot build an APK or run
Android. The Java code was compiled against the real Android 15 and Android 6
API libraries and Capacitor 7.6's own classes; the timing and maths logic
passed 31 unit tests; and the settings screens passed 41 browser checks.

1. **Settings → Alarm** shows the checklist. Tap **Allow** for notifications
   and **Open settings** for "Alarms & reminders"; both should turn green when
   you come back.
2. **Add an alarm** a couple of minutes ahead, **lock the phone**, and wait.
   - The screen should turn on with the maths screen over the lock screen.
   - Three wrong answers should each show the right answer and a new question.
   - Three right answers should stop the sound and close the screen.
3. Use **Test in 10 seconds** with APEX **swiped away** from recent apps.
4. **Restart the phone** with an alarm set for a few minutes later; it should
   still ring.
5. **Finance → Export CSV**: a message should say the file is in
   Downloads/APEX. Open it from the phone's Files app.
6. **PYQs**: a downloaded paper's **Open** should offer your PDF viewer.

If something fails, the most useful information is the phone model, the
Android version, which step failed, and anything shown on screen.

### Phones that stop background apps

Some manufacturers (Xiaomi, Oppo, Vivo, OnePlus, Samsung and others) add their
own battery restrictions. Exact alarms usually still ring, but if one is late
or silent, set APEX's battery use to **Unrestricted** (Settings → Alarm →
Battery → Open settings), and on Xiaomi also enable **Autostart** for APEX.

---

## How it works

| Piece | What it does |
|---|---|
| `AlarmStore` | Keeps alarms in the app's own storage, so they work without the web view loading. Alarms belong to the phone and are **not** synced. |
| `AlarmTime` | Works out the next ring time: repeat days, the new year, leap days, and daylight saving (a missing time rings at the next valid minute; a repeated time rings once, at the first). |
| `AlarmScheduler` | Uses Android's `setAlarmClock`: exact, allowed in Doze, shown as the alarm icon in the status bar. Without the "Alarms & reminders" permission (Android 12+) it falls back to an alarm Android may delay by a few minutes, and Settings says so. |
| `AlarmReceiver` | When an alarm fires: starts the ringing service, books a repeating alarm's next day, switches a one-off alarm off. |
| `BootReceiver` | Re-schedules every alarm after a restart, a clock or timezone change, or an APEX update (Android forgets alarms on restart). |
| `AlarmService` | A foreground service: plays the sound (looping, as an alarm sound, optionally rising in volume), vibrates, and shows a full-screen notification that opens the maths screen. It stops after 15 minutes and leaves a "missed alarm" notification. |
| `RingActivity` | The maths screen. Three questions, all correct. A wrong answer shows the right one and gives a new question, keeping your progress. Back does nothing while an alarm rings. Shows over the lock screen. Recently asked questions are not repeated. |
| `AlarmMath` | Easy: two-digit + and −, times tables. Medium: teen × single digit, two-step sums. Hard: two-digit × two-digit, 17 × 9 − 46, exact division, squares. Every answer is a whole number. |
| `ApexAlarmPlugin` | The bridge to the web pages: alarms, status, opening Android's settings screens, choosing and previewing sounds, test and practice alarms, saving files to Downloads/APEX, and opening files in another app. |

### Permissions it asks for

| Permission | Why |
|---|---|
| Notifications (Android 13+) | To show the alarm and its maths screen. |
| Alarms & reminders (`SCHEDULE_EXACT_ALARM`) | To ring at the exact minute. |
| Full-screen intent | To open the maths screen over the lock screen (Android 14+ can switch this off; Settings shows it). |
| Foreground service, wake lock, vibrate | To keep ringing with the phone locked. |
| Start at boot | To re-schedule alarms after a restart. |

APEX deliberately does **not** use `USE_EXACT_ALARM`. Google Play allows that
permission only for apps whose main purpose is an alarm clock.

### Sounds

- The phone's own alarm sound (the default).
- **APEX Pulse** and **APEX Rise**: two original tones generated for APEX.
- Any of the phone's alarm or ringtone sounds, chosen with Android's own picker.
- Any audio file (up to 15 MB). It is **copied** into APEX's storage, so the
  alarm still works if the original is moved or deleted.

If a chosen sound can't be played, the alarm falls back to APEX Pulse rather
than ringing silently.

---

## Downloads and PDFs on Android

Android's web view cannot save a download or display a PDF on its own. On
Android, APEX now:

- **saves every download to `Downloads/APEX`**: finance JSON and CSV, full
  backups, quote exports, and PYQ "Save a copy". A message says where the file
  went. Nothing is uploaded.
- **opens PYQ papers in the phone's PDF viewer.**

On Android 6–9, files go to APEX's own folder (shown in the message), because
those versions have no shared Downloads collection for apps.

---

## Platforms

| | Alarm | Why |
|---|---|---|
| **Android app** | Yes, fully | Uses the system's alarm-clock scheduling, a foreground service and a lock-screen activity. |
| **Windows app** | No, by design | Computers are usually asleep or off at alarm time, and a desktop app cannot wake one reliably. Settings → Alarm explains this. |
| **iPhone / iPad** | No | APEX on iOS is a web app. iOS does not let web apps run or play sound in the background, and notifications have no guaranteed timing and cannot require the maths. A native iOS app could use Apple's AlarmKit (iOS 26+), but that would be a separate iOS project. |
| **Web browser / PWA** | No | Browsers pause or close pages that are not on screen. |

The web side is already structured so a future native iOS version could plug
in behind the same Settings screen: it only needs a native plugin with the
same method names as `ApexAlarm`.
