# APEX 5.8.0

Built on the 5.7 code in the repository. No feature was rebuilt from scratch,
and no data is deleted or changed by the upgrade.

## What's new

### 1. Clock: digital or analogue
- **Settings → Appearance → Clock** and the **Appearance** page both offer
  Digital or Analogue. The Home clock changes at once, with no restart.
- The choice is saved in `apexClock.style`, which syncs to your account.
  A 5.7 setting without a style opens as digital, and a corrupt one falls
  back to the default.
- The analogue dial has hour, minute and second hands, and AM/PM in 12-hour
  mode. The 12/24-hour switch still works for the digital clock (click it).
- Faces: Standard digital and Classic dial are free. Segment digital, Neon
  digital, Minimal dial, Roman dial and Chronograph are in the Apex Store.

### 2. Monthly targets, fully custom
- A new **Targets** page (sidebar, Home tile) and a summary card on Home.
- Any number of targets per month, each with a title and optional details.
- Two kinds:
  - **A number to reach**: a target value and a unit (papers, problems,
    pages…). You update the progress yourself (+1, Update), or APEX counts
    it for that month from your records: study hours, sessions, Paper
    Solving, Revision, chapters, tests, habit check-ins or workouts.
  - **Done / not done**.
- Optional deadline. Overdue targets are flagged.
- Going past the target counts as **Completed · exceeded** and keeps the real
  value (12 / 10, 120%). The bar stops at 100%.
- Invalid input is refused: a target of 0, negative or non-numeric values,
  numbers too large, a deadline before the month starts, or an empty name.
  Damaged stored records are skipped, never drawn with a broken bar, and are
  kept in storage.
- Every month keeps its own targets. **History** lists earlier months, and
  you can filter by status or search.
- Your 5.7 monthly study targets are copied once into the new format, as
  counted targets. A signed-in device waits until it has synced before
  copying, and the copy is recorded on your account, so a target you delete
  can't reappear from another device. The 5.7 record itself is left
  untouched.

### 3. Long-term goals, a separate system
- A new **Goals** page. Each goal has a title, details, an optional start
  date and target date, and either a number to reach or done/not done.
- Statuses: Not started, In progress, Paused, Completed. You can start,
  update, pause, resume, complete, reopen, archive, restore or delete a goal.
  Deleting asks first.
- Shows days left or days overdue, and a pace marker ("where you would be at
  an even pace").
- Kept completely apart from monthly targets: changing one never touches the
  other (this is tested).

### 4. Challenge library: 140 challenges
- Grouped by duration, and filterable by duration, tier, area and status:
  - **Short-term** (today; 23 challenges)
  - **Medium-term** (this week; 36)
  - **Long-term** (this month: 32, all shown; lifetime milestones: 49)
- Five tiers: Easy, Moderate, Hard, Extreme, Legendary. Each day and week you
  get one short- and one medium-term challenge per area and tier. Every
  monthly challenge and milestone is always shown.
- New measurements: focused sessions (45+ min), deep sessions (90+ min),
  chapters finished, study and habit streaks, best single subject, tests
  scoring 70%+ and 90%+, completed targets and goals (only if completed on a
  later day than created), and your level.
- Healthy by design:
  - No daily challenge asks for more than 4 hours of study.
  - Weekly fitness stays at no more than 4 training days, 12 km of running or
    2 hours of football.
  - Rest days earn rewards.
- **Paid once:** the server checks your synced records and records each claim
  with a unique key (day, week, month or lifetime). Twelve claims at the same
  moment pay once (tested), and double clicks are ignored.
- Task challenges are switched off. Their rows and your past claims stay.

### 5. Apex Store: 54 items
- Themes (13, six new, including the legendary Prism), accent colours (6),
  clock faces (5), UI styles (5), heading fonts (3), app icons (6),
  badges (6), frames (5), and the 5 advanced analytics modules.
- Every item has a real effect, a description and a price or an unlock rule.
  Some can only be earned through milestones (Crown badge, Gold and Legend
  frames, Summit badge).
- **Preview** before buying, then **Use / Equip** and **Unequip**. Your
  choices are saved in `apexCosmetics`, which syncs, so they follow you to
  every device. An item that isn't owned on the signed-in account is never
  applied. Settings → Appearance lists everything you own.
- Badges and frames appear on your player mark in Rewards.

### 6. Apex Credits
- A new token symbol: a gold hexagonal coin with the APEX peak. It replaces
  ◆ everywhere: header, balance, challenge rewards, prices, history, the
  sidebar and the Home tile. The Progression tile, which is XP rather than
  credits, now uses ▲.
- Prices rose by about 20% (Ocean 150 → 180, Frosted glass 250 → 300…).
  There are many more ways to earn, so a typical student earns about
  1,200–1,800 credits a month.
- **How Apex Credits are earned** on the Rewards page explains every source.
- Balances and history are never changed by the upgrade (tested against a
  real 5.7 database). The balance can't go below zero.

### 7. Task Control removed
- The page, sidebar, More-sheet entry, task code and styles are gone, along
  with the Analytics Tasks tab, task challenges, XP for new tasks, the XP
  penalty for unfinished tasks, and the "tasks ticked off" Daily Target kind.
  An existing target of that kind becomes one you tick off by hand.
- Saved tasks (`apexTasks`) are kept exactly as they were, still sync and
  stay in backups. XP and credits already earned from them are kept.

### 8 and 9. The PYQ reader
- APEX now shows papers with its own reader (pdf.js 4.10, bundled in
  `src/vendor/pdfjs`, so it works offline and in the Windows app). It has
  single-page and two-page modes, zoom (fit page, fit width, 50–300%), a page
  number box, keyboard control (← → PgUp PgDn Home End + − F) and swipe on
  touch screens.
- **Full screen:** the button or F. The reader fills the window, and the
  Windows app itself goes full screen. Esc or "Exit full screen" leaves it
  (a second Esc closes the reader). If the system refuses full screen, the
  reader still fills the window.
- **Book page turn (two-page mode):** the page lifts from its free edge, bends
  over the spine with the next page on its back, casts a shadow and lands.
  Backward turns are mirrored.
- During a turn, further presses are ignored, so the reader is never left
  half-turned. With Reduce motion switched on, pages change with a short
  fade. Single-page mode never animates.
- Android still opens papers in the phone's PDF viewer, as in 5.7.

### Android build fix
- The plugin's Java code uses AndroidX (`ActivityResult`), but
  `android-plugins/apex-alarm/android/build.gradle` never asked for it.
  Capacitor's core library adds AndroidX for itself only, so compilation
  failed with "package androidx.activity.result does not exist". The fix adds
  AndroidX to the plugin, the same way Capacitor's own plugin template does.
- `.github/workflows/android.yml` is rewritten:
  - It runs on every push to main that changes the app, and also by hand or
    on a version tag.
  - It accepts the SDK licences and caches Gradle.
  - The APK is named `APEX-5.8.0-buildN.apk` and shows version 5.8.0.
  - If a build fails, the run's summary shows the first Gradle errors, and
    the full log is uploaded as `android-build-logs`.

### Also fixed
- A corrupt saved value used to be copied into a new `apex.corrupt…` key on
  every read. A key read every second, like the clock, could slowly fill the
  device's storage. Each bad value is now kept and reported once.
- Analytics no longer breaks if asked for a tab that doesn't exist.

## Database changes (`supabase/apex-5.8.sql`)
- `challenge_defs` gains a `duration` column. The checks now allow the
  `monthly` cadence, the five tiers (old values are renamed: medium →
  moderate, elite → extreme) and the planning and progress areas.
- `store_items` allows the new kinds: accent, clock, font, badge, frame.
- New sync collections `mtargets` and `goals`. Row level security is
  unchanged: players read only their own rows, and nobody writes the credit
  tables directly. Every function is `security definer` and uses
  `auth.uid()`, never a client-supplied id.
- Replaced functions: `apex_metric`, `apex_rotation`, `apex_challenge_view`,
  `my_progression` (adds `monthly`, `month`, `month_ends`, `duration`,
  `tier`) and `claim_challenge` (monthly periods, early "already claimed").
  New internal helpers `apex_longest_run` and `apex_period` can't be called
  by players.
- `apex-progression.sql` no longer holds the catalogue and challenge list
  (they moved to `apex-5.8.sql`), and its area check includes the 5.8 areas,
  so re-running it never fails.
- **Safe to run again.** Nothing is dropped, and no wallet, ledger row,
  claim, purchase or synced record is changed. This was tested by building a
  real 5.7 database with your 5.7 SQL, creating credits, claims and a
  purchase, then applying 5.8: everything was identical afterwards.

## Tests run (all on this build)

| Suite | Result |
|---|---|
| `tests/suite_58.py` (new: clock, targets, goals, Task Control, token and cosmetics, reader) | 131/131 |
| `tests/cloud/test_58_server.py` (new: library, rotation, measurements, paid-once with 12 parallel claims, store, sync isolation, upgrade) | 76/76 |
| `tests/cloud/test_58_app.py` (new: two devices and a second player, legacy and publishable keys) | 36/36 and 36/36 |
| Upgrade from a real 5.7 database (ad hoc) | 8/8 |
| `suite_57_parts2to5` / `suite_57_part1` / `test_57_server` / `test_57_app` / `test_57_cloud` | 133 / 41 / 35 / 21 / 27, all passing |
| `suite_56_part4` / `suite_56_part5` / `suite_56_sidebar` | 38 / 41 / 20, all passing |
| `test_database` / `test_app_sync` / `test_admin` / `test_progression` / `test_rewards_app` | 65 / 65 / 8 / 51 / 51, all passing |
| Android alarm logic on the JVM | 31/31 |
| `suite_56_part1` | 112/113; the one failure ("Home shows the next special day") fails the same way on 5.7 |
| Legacy `tests/suite.py` (5.1) | stops at a removed 5.2 feature, the same on 5.7 |

Older suites were updated only where 5.8 changed what they check on purpose:
- Task checks now run on monthly targets.
- Prices, challenge counts and the sidebar count match 5.8.
- The token replaces ◆, and the version is 5.8.

## Known limitations
- **Page curl:** the curl is real 3D (hinged strips with shading), but the
  bend runs straight down the page. A diagonal corner-first curl, as when a
  page is lifted by one corner, is not drawn.
- **Reader:** you can't select or search text, follow links, fill forms or
  print inside the reader. Use "Save a copy" to open the paper elsewhere.
- **Windows full screen:** uses the window's own full screen (allowed in
  `capabilities/default.json` since 5.6). This was tested in Chromium, not on
  your Windows PC.
- **Android:** the build fix couldn't be test-built here, because this
  machine can't reach Google's Android servers. The cause and fix match
  Capacitor's plugin template. If a build still fails, the run's summary
  shows the exact error.
- **App icons:** change the window, taskbar and browser tab. Android, iOS and
  installed web apps keep their home-screen icon.
- **Self-reported records:** challenges count what you log. Caps and the
  "completed on a later day" rule limit gaming, but can't stop made-up
  entries.

## Installing 5.8 (manual steps)
1. **Supabase, one SQL file.** Open your project → **SQL Editor** →
   **New query**. Paste the whole of `supabase/apex-5.8.sql` → **Run**. It
   should say "Success. No rows returned". Do this **before** opening 5.8 on
   any device, otherwise targets and goals can't sync yet.
2. **Upload the changed files** to GitHub (Add file → Upload files), keeping
   the folders. The website uploader skips `.github`, so replace the Android
   workflow by hand:
   - On GitHub, open `.github/workflows/android.yml` and click the pencil
     (Edit).
   - Select everything (Cmd+A), delete it, and paste the contents of the new
     `android.yml`.
   - Click **Commit changes**.
3. **Windows:** the Windows workflow builds on the push. Install the new
   build, and the header shows **v5.8**.
4. **Android:** the Android workflow also builds on the push. Download
   `apex-android-apk` from the run, and install `APEX-5.8.0-buildN.apk`.
