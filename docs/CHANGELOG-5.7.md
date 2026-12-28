# APEX 5.7

Everything in the 5.7 brief, in one update. **Set-up steps are at the end
of this file** ("Installing 5.7"): two SQL files to re-run, one SQL line to
make yourself the admin, and the PYQ folder link.

| Section | What it covers |
|---|---|
| Part 1 | Rewards and the Apex Store repaired; Tests and Tasks earn credits; APEX dialogs everywhere |
| Part 2 | Home: digital clock, Daily Targets with reminders and Windows notifications, pinned special days, Monthly Study Targets |
| Part 3 | The Analytics page; advanced search for Study, Tests and Fitness |
| Part 4 | Tests: exam types and series, goals, clearer steadiness and trend, a strict verdict, What the numbers say rebuilt, the percentage calculator, editing tests |
| Part 5 | Quotes window, Appearance and wallpaper, PYQ library read automatically from Google Drive, system tray |

---

# Part 1: Rewards repair, new reward sources, APEX dialogs

There is no separate `apex-5.7.sql`. Re-running `apex-progression.sql` after
a separate upgrade file would have put the 5.6 functions back while the new
challenges stayed active, which breaks Rewards. Keeping everything in one
file means re-running it is always safe.

---

## Rewards and the Apex Store

The 5.6 rewards tests all passed against a local copy of the server, so the
failure was in how the app and server behave with real data and real
devices. These were found and fixed; any one of them can leave the Rewards
page empty.

| Problem in 5.6 | What happened | 5.7 |
|---|---|---|
| Saved rewards tied to the Player ID | Until the profile had loaded (or if loading it failed), the page treated your own saved rewards as another player's and showed nothing; reward themes showed as locked for the same reason (`platform.js`) | Tied to the signed-in account's id, which the session always has |
| A new device was not synced after sign-in | A device with no data was linked only when Settings was drawn, and its first sync waited for the next change or the 3-minute timer. Confirmed: with the 5.6 code a freshly signed-in device never reached "synced" in the test | Linked and synced immediately after sign-in, sign-up and start-up |
| Rewards loaded only on two occasions | Opening the Rewards page, or another device's records arriving | Also after sign-in, linking, start-up, every completed sync, coming back online and returning to APEX |
| Dropped reloads | A reload asked for while one was running was ignored | It runs straight afterwards |
| One bad record broke everything | The server cast values in your synced records directly. An impossible date (2026-02-30) or an unreadable habit flag raised an error, and the whole rewards answer failed: no balance, no challenges (confirmed against the 5.6 code) | Every value is read safely; a bad value counts as missing. Each challenge is measured on its own, so one problem can never hide the rest |
| Claiming before syncing | A challenge finished a moment ago said "Not finished yet" | Claiming syncs first; pressing Claim repeatedly sends one claim |
| A blank page on any error | Nothing on screen explained what went wrong | Loading placeholders, empty states and an error card with the server's message and a Retry button; if drawing the page itself fails, it says so instead of staying blank |

Also: requests made while signed out send a publishable key
(`sb_publishable_…`) in the `apikey` header only, as Supabase documents for
these keys, and `tools/pyq-admin.mjs` does the same for secret keys. Your
working sign-in shows your project accepted the old way too; this is a
precaution, and is tested against a deliberately strict test server.

### Tests and tasks now earn Apex Credits

| Area | Challenge | Reward |
|---|---|---|
| Tasks, daily | Tick off 3 tasks today / 5 tasks today | 5 / 10 ◆ |
| Tests, weekly | Record a test / 2 tests / tests in 2 subjects | 20 / 35 / 35 ◆ |
| Tasks, weekly | Tick off 15 tasks / tasks on 5 different days | 30 / 30 ◆ |
| Milestones | 10 tests, 50 tests, 100 tasks | 60, 150, 60 ◆ |

- Each day and week shows one challenge per area: 4 daily (study,
  fitness, habits, tasks) and 5 weekly (plus tests); 17 milestones.
- Each challenge pays once per day, week or lifetime, however much more you
  log. The same test saved twice (same subject, name and date) counts once.
- A task counts on the day it is ticked off. APEX now records that day
  (`doneDay`); unticking removes it. Tasks ticked before 5.7 have no day and
  do not count.
- Every credit is in the History tab, with the balance after it.

## APEX dialogs instead of browser pop-ups

All 19 browser pop-ups (`confirm`, `prompt`, `alert`) are replaced by one
dialog system (`src/dialogs.js`) in APEX's own design: the card surface and
corners, the same buttons, the theme's colours.

- **Every dialog names the record** it is about, for example "Physics —
  Prelim 1 · 52/80 (65.0%)".
- **Deleting starts on Cancel**, so Enter never deletes by accident. Escape
  and a click outside also cancel.
- **Feedback:** a short "Task deleted", "Habit updated" and so on appears
  afterwards.
- **Phones:** buttons stack full width, 46 px tall.
- **Now asked first (5.6 deleted these at once):** tasks, test records,
  finance entries.
- **Now an APEX dialog:**
  - editing and deleting tasks, habits and study records; deleting fitness
    records and special days
  - removing a downloaded PYQ, deleting alarms, quotes and restoring default
    quotes
  - XP reset, buying in the Store, switching player, signing out with
    unsynced changes
  - restoring cloud backups and snapshots, and importing backups, XP files
    and quote files
- Choices that used OK/Cancel to mean Merge/Replace now show named buttons:
  **Merge** (recommended) and **Replace**, with a second confirmation for
  Replace.

---

# Part 2: Home

## Digital clock (replaces APEX Watch)

- Local time with seconds and the full date, for example
  **Wednesday, 23 December 2026** and **08:10:35 PM**.
- Ticks on the second by itself, in the device's own timezone.
- **Click the clock** to switch between 12-hour and 24-hour.
- **Customise:** colour (theme accent, white, ice, mint, amber, rose) and
  ambience (calm, glow, neon, minimal). Saved and synced (`apexClock`).
- The watch is retired from Home. Its saved settings (`apexWatch`) are
  **not deleted**: they stay in storage and backups. A watch photo can be
  reused as wallpaper (Appearance → Use my old watch photo).

## Daily targets

- **Add, edit and remove** targets in APEX dialogs. Each repeats **every
  day** or is for **today only**.
- **Two kinds:**
  - **Ticked off by hand**, for anything.
  - **Counted from your records:** study minutes, minutes in one subject,
    study sessions, chapters finished, tasks ticked off, habit check-ins,
    workouts, tests recorded. These are re-measured every time Home is
    drawn, so logging, editing or deleting a record updates them at once.
    A counted target that is complete cannot be unticked by mistake.
- **Progress:** done and remaining counts, a progress bar, a bar per counted
  target, and the last seven days (all done, part, missed, no targets).
- **Reminders:** each target can have a reminder time.
  - **In APEX:** a reminder banner on the Home card, and an alert.
  - **Windows notifications** through Tauri's notification plugin. The
    browser's notifications are used on the web, and nothing on devices that
    have neither. Permission is asked with a button first, never by surprise.
  - **Once per target per day.** A reminder is skipped if the target is
    already done.
  - **If APEX was closed at the time,** the reminder shows the next time it
    runs that day, up to 6 hours late; later than that it is dropped.
  - **Restarts never repeat a reminder:** what was shown is remembered on
    the device (`apexReminderLog`, two weeks, not synced).
- **System tray (Windows):** closing the window keeps APEX running in the
  tray, so reminders still fire.
  - Click the tray icon, or choose **Open APEX**, to bring it back.
  - **Quit APEX** in the tray menu ends it.
  - Opening APEX again while it is in the tray shows the same window; a
    second copy never starts, so two copies can never write to the same
    storage.

## Pinned special days

- **Pin to Home** on any special day, at most **three**. Pinning a fourth
  asks which one to unpin.
- **Each pin has its own colour,** chosen when pinning.
- **Countdowns on Home:** days to go, Tomorrow, Today, or Passed for a
  one-off day that has gone. Yearly days roll to their next date.
  Countdowns update at midnight.
- The pin and its colour are saved **on the special day itself** (fields
  `pinned`, `pinColor`), so there is no second database, and they sync and
  back up with Special Days. Deleting a day removes its countdown.

## Monthly study targets

- **Targets for each month:** total hours, study sessions, chapters
  finished, and hours and chapters for each subject. Every target is
  optional and editable at any time.
- **Progress:** actual / target and a percentage per target, how many are
  met and how many remain, and a "behind pace" note during the month.
- **History:** previous months open with ‹, and nothing is reset when a
  month begins (`apexMonthlyTargets`, one record per month, synced).
- **Chapters finished:** the "I finished this chapter" box in the Study
  logger was in 5.6 but only gave XP; it is now saved on the study record
  (also editable). Chapters finished before 5.7 are taken from your XP
  history, so they count too, once per subject and chapter.

---

# Part 3: Analytics and search

## The Analytics page (sidebar, More, and a Home tile)

- **Six tabs and a period** (30 days, 90 days, 12 months, all time).
- **Computed every time from your records.** Nothing is stored, so edits
  and deletions show at once.
- **Too little data** gets a sentence saying what is needed, never a
  made-up number.

| Tab | Shows |
|---|---|
| Study | total and period time, average per study day and per calendar day, consistency (% of days), average session, current and longest streak, chapters finished; daily (30 days), weekly (12 weeks) and monthly (12 months) hours; by subject and by study type, with the learning-to-revision ratio; average by weekday; like-for-like comparisons (this week vs the same days last week, this month vs the same days last month, last 30 vs the 30 before); best day, week and month; subject progress (hours, sessions, chapters, type mix); how often daily and monthly targets were met |
| Tests | count, overall and period average, highest and lowest, % of tests meeting their goal; per subject: average, best, lowest, steadiness, trend, verdict; average by exam type; series totals over time; monthly average |
| Fitness | workouts, training days and %, days per week, rest days, streak, weeks with 3+ days; training days per week and workouts per month; per exercise: sessions, best set, first → latest best set, total reps; pull-up and push-up progression charts; running and cycling totals, longest, fastest pace, monthly distance; football minutes, matches vs training, average rating; this period vs the one before |
| Habits | completion over every day since each habit began, current and longest streak, missed days, last 30 vs the 30 before, this week vs the same days last week, monthly completion |
| Finance | money in, out and net, average monthly spending, biggest expense, share of income kept, spending by category, money out per month, spending by weekday |
| Tasks | completion rate, open tasks, tasks completed per day (from 5.7 on, when the completion day is recorded) |

## Advanced search: Study logs, Tests, Fitness

- **One compact row of drop-downs** on each page; filters combine (for
  example December 2026 + Physics + Revision).
- **Clear filters**, a result count with totals (minutes, marks, reps,
  distance), and a clear empty state.
- **It searches every record,** including old ones and ones synced from
  other devices, not just the 30 listed on the page.
- **Filters by section:**

| Section | Filters |
|---|---|
| Study | subject, study type, year, month, date, finished chapters, text in chapter or notes |
| Tests | subject, exam type, series, year, month, date, score band, test name |
| Fitness | exercise or activity, kind, year, month, date, notes |

- **Results can be edited or deleted** with the same APEX dialogs, and
  every total updates.

---

# Part 4: Tests

- **New fields:** Exam type (Unit test, Prelim, Boards, Mock, Class test,
  Other) and Exam series (for example "Prelim 1").
  - Older tests keep their name, and APEX does not guess their type.
  - They can be edited; a note says how many have no type.
- **Editing tests** (5.6 could only delete).
- **Compare one exam type:** a selector recalculates every statistic for
  Prelims only, Boards only and so on. With "All tests" and mixed types,
  APEX says the comparison mixes papers of different difficulty.
- **Goals** (`apexTestGoals`, synced):
  - an overall percentage, a minimum acceptable percentage, and a target and
    minimum per subject
  - all of them separately per exam type, so Boards can be stricter than
    Prelims
  - percentages, so tests with different maximum marks are judged alike
- **Steadiness:** the standard deviation of your last 8 scores, needing at
  least 3. Labels: under ±5 very steady, ±5–10 steady, ±10–15 variable,
  over ±15 erratic. Each subject row says it in words, for example "within
  ±2.0 points of 72.0% across 3 tests".
- **Trend:** the best-fit line through your last 8 scores, in points per
  test, plus the last 3 against the 3 before. +1.5 or more is improving,
  −1.5 or less declining.
- **Verdict:** strict, against your goals.
  - It uses your recent form (the last 3 tests). Any of them under your
    minimum is "Below minimum", whatever the average.
  - **Gap to the target:** "Just short" or "Closing in" within 5 points,
    "Below target" within 12, "Well below target" beyond that.
  - "On target" only when the target is met.
  - With no goal it says so instead of praising. With fewer than 2 tests,
    "Too early".
- **Overall verdict card:**
  - whether you meet your goal, and by how much you fall short
  - which subjects are below expectations
  - whether you are moving towards the goal
  - the single most important weakness
  - what it was based on
- **What the numbers say, rebuilt.** Every line states its evidence:
  - most and least consistent subjects (only with 3+ tests, and least
    consistent only when it really varies)
  - improving and declining subjects
  - subjects below your goals, with the gap
  - needs improvement
  - the last 30 days against the 30 before
  - subjects missing from the latest series
  - a warning when exam types are mixed

  A subject can never be both most and least consistent, or both improving
  and declining.
- **Percentage calculator:**
  - choose a series: total marks, total maximum, overall percentage, and
    each subject's percentage against its goal, using each subject's own
    maximum marks
  - a subject recorded twice in a series counts once (the latest), and it
    only reads your tests, so it never creates records
  - **Enter a whole series at once:** one form for every subject. Entering
    the same series again updates instead of adding duplicates.

---

# Part 5: Quotes, appearance, PYQ library

## Quotes window (sidebar, More, and "All quotes" on Home)

- **Your quotes and the APEX quotes** on separate tabs, each with search.
- **Add, edit and delete** your own quotes here.
- **Your quotes were already in your cloud account since 5.6** (the
  `apexQuoteLibrary` list syncs). The window says whether they are synced,
  and the quote-of-the-day updates after changes.

## Appearance and wallpaper

The 5.6 app had no wallpaper page, so this is new, with all three of the
things you asked for: themes, a background image, and the clock.

- **Background:** the APEX default, six built-in wallpapers (Aurora, Dusk,
  Deep sea, Ember, Graphite, Night track), or **your own photo**.
  - Photos are scaled to 2560 px and kept on this device only (IndexedDB
    `APEXMEDIA`). They are too large to sync; the choice of wallpaper syncs.
  - Your old watch photo can be reused.
- **Dim and soften:** cards become slightly translucent over a wallpaper, so
  text stays readable.
- **Themes** in a grid (reward themes show a lock and open the Store), and
  **clock** settings.

## PYQ library: put PDFs in the Drive folder, nothing else

- **APEX reads the shared Google Drive folder itself,** with the Drive API
  key it already uses for downloads. No PowerShell, no `pyq-admin`.
- **Folder layout:**

```
JEE Main / 2024 / <file>.pdf
JEE Advanced / 2023 / <file>.pdf
Topic-wise / Physics / Rotation / <file>.pdf
```

- **Details read from the folders and file names:**
  - **From the folders:** exam and year, or under Topic-wise, subject and
    topic.
  - **From the file name, only when it says so plainly:** subject, session
    and paper (Physics, Shift 1, January, Paper 2). A year range such as
    2019–2024 is not read as one year.
  - **Nothing is guessed:** a detail that cannot be read is left empty and
    marked.
- **Every sync compares with the last:**
  - **New** files are added.
  - **Changed** files are marked; a downloaded copy says "a newer version is
    in Drive".
  - **Deleted** files are moved to a "Removed from the Drive folder" section,
    not silently dropped. A copy already downloaded still opens there.
  - Each file is indexed once, by its Drive file id.
  - Non-PDF files are skipped and counted.
- **Sync status:** the last successful sync time, what changed, and a
  **Sync now** button.
- **Failures:** a failed sync changes nothing, shows the reason in plain
  words (folder not shared, wrong key, Drive unreachable), and retries after
  1, 2, 5 and then every 15 minutes.
- **When it syncs:** on opening the PYQ page (if over 5 minutes old), when
  APEX starts or comes back online (if over 30 minutes old), and every 30
  minutes while running.
- **Admin, only your account:**
  - **Set the folder** once inside APEX, for every player.
  - **Correct a paper's details** (title, exam, year, subject, topic) or
    **hide** a paper. Corrections reach every player.
  - Other players cannot do either (tested).
- **Earlier catalogue:** papers added earlier with `tools/pyq-admin.mjs` are
  still listed; a file in both places is listed once.
- **Device only:** the index is kept on each device (`apexPyqDrive`) and is
  never part of player data or backups.

---

# Database changes (all safe to re-run; no data is changed)

| File | Change |
|---|---|
| `supabase/apex-schema.sql` | Sync accepts three more collections: `targets`, `targetLog`, `monthTargets`. New tables `apex_admins` (no player access), `apex_settings` (public read; only the PYQ folder can be set, by an admin), `pyq_overrides` (public read; admin writes). New functions `apex_is_admin()`, `apex_set_setting()`, `pyq_set_override()` |
| `supabase/apex-progression.sql` | Part 1: safe value readers, each challenge measured on its own, Tests and Tasks challenges, the area check widened |

Settings that sync as single values: `apexTestGoals`, `apexClock`,
`apexWallpaper`. If the app runs before the SQL has been re-run, the server
refuses the three new collections. APEX keeps them on the device and, since
5.7, tries again every 6 hours, so they go up once the SQL has been run.

**Rollback:** remove the three collection names from
`apex_sync_collection_ok` and the new tables are simply unused. Nothing
else depends on them.

# New permissions (Windows app)

- `src-tauri/Cargo.toml`:
  - the `tray-icon` feature
  - `tauri-plugin-notification`
  - `tauri-plugin-single-instance` (desktop only)
- `src-tauri/capabilities/default.json`: `notification:default`.
- `src-tauri/src/lib.rs`: the tray menu, hide-on-close, single instance.

The Rust code was compile-checked here with `cargo check` (Rust 1.97) on
Linux. The Windows build itself runs only on your GitHub Actions.

---

# Files

## New (14)

| Path | Contents |
|---|---|
| `src/dialogs.js` | APEX dialogs and short confirmations (Part 1) |
| `src/design-57.css` | Styles for everything new in 5.7 |
| `src/data57.js` | One read-only view of your records, shared by Home, Analytics and search |
| `src/home57.js` | Clock, pinned countdowns, daily targets and reminders, monthly targets |
| `src/search57.js` | Advanced search |
| `src/analytics57.js` | The Analytics page |
| `src/pages57.js` | Quotes window, Appearance and wallpaper |
| `src/pyq-drive.js` | Reading the PYQ folder from Google Drive |
| `docs/CHANGELOG-5.7.md` | This file |
| `tests/suite_57_part1.py` | 41 checks |
| `tests/suite_57_parts2to5.py` | 135 checks |
| `tests/cloud/test_57_server.py` | 35 checks |
| `tests/cloud/test_57_app.py` | 21 checks (22 with a publishable key) |
| `tests/cloud/test_57_cloud.py` | 27 checks |

## Changed

| Path | Change |
|---|---|
| `src/index.html` | New pages (Analytics, Quotes, Appearance), sidebar and More entries, Home tiles, scripts, a hook for new pages in the router; old habit dialog removed; version 5.7 |
| `src/tests.js` | Part 4 |
| `src/pyq.js` | The Drive folder merged into the library: sync panel, topics, removed papers, admin corrections |
| `src/specialdays.js` | Pin to Home, pin colours, APEX dialogs |
| `src/script.js` | Chapter completion saved on study records; task completion day; APEX dialogs |
| `src/cloud.js`, `src/platform.js` | New data synced and backed up; refused changes retried; Part 1 fixes |
| `src/progression.js`, `src/tests.js`, `src/finance.js`, `src/alarm.js`, `src/quotes.js`, `src/xp.js` | Part 1 |
| `src/sw.js` | Build `apex-5.7.0`; caches the new files |
| `supabase/apex-schema.sql`, `supabase/apex-progression.sql` | See Database changes |
| `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json` | Tray, notifications, single instance; version 5.7.0 |
| `tools/pyq-admin.mjs` | Secret keys sent in `apikey` only |
| `tests/cloud/stack.py`, `tests/cloud/test_app_sync.py`, `tests/cloud/test_rewards_app.py`, `tests/cloud/test_progression.py`, `tests/suite_56_part1.py`, `tests/suite_56_part4.py`, `tests/suite_56_part5.py`, `tests/README.md`, `README.md` | Updated for 5.7 |

`src/cloud-config.js` is **not** changed, so your keys stay as they are.

---

# Test report

All in headless Chromium (timezone Asia/Kolkata), and for the cloud against
PostgreSQL 16, Supabase Auth 2.200 and PostgREST 16.8. The app suites also
ran a second time with a publishable key on a gateway that refuses a
publishable key sent as a bearer token.

| Suite | Result |
|---|---|
| 5.7 Parts 2–5, on the device | 135/135 |
| 5.7 Part 1, on the device | 41/41 |
| 5.7 cloud: new data on two devices, PYQ admin (older key / publishable) | 27/27 / 27/27 |
| 5.7 server rewards | 35/35 |
| 5.7 rewards app (older key / publishable) | 21/21 / 22/22 |
| 5.6 two devices (older key / publishable) | 65/65 / 65/65 |
| 5.6 rewards app (older key / publishable) | 51/51 / 51/51 |
| 5.6 database, progression, admin | 65/65, 51/51, 8/8 |
| 5.6 Part 1, Part 4 (design), Part 5 (alarm settings), sidebar | 113/113, 38/38, 41/41, 20/20 |

**Total: 876 checks, all passing.** Pages were also reviewed in screenshots
at 1280–1440 px and 390 px.

## Not tested here

- **Your real Supabase project and real Google Drive:** this machine cannot
  reach either, so Drive was a stand-in that answers like the real API.
- **The Windows build:** the tray, Windows notifications and single
  instance compile, but only your GitHub build and a run on your PC prove
  them. The first reminder asks Windows for permission.
- **Android:** the Android build is unchanged in how it is built. The new
  pages are the same web code. Reminders on Android show in APEX only
  (Android notifications for targets are not part of 5.7).
- **The alarm's Java logic tests** were not re-run (no Java here); none of
  that code changed.

## Known limitations

- **Reminders need APEX running:** open, or in the tray on Windows. They do
  not wake a closed app.
- **Your own wallpaper photo stays on the device** where you chose it.
- **Tasks ticked off before 5.7** have no completion day, so they count in
  totals but not in daily figures or task rewards.
- **Old tests have no exam type** until you set one (APEX does not guess).
  Until then they appear under "All tests" only.
- **The PYQ folder must be shared** "Anyone with the link can view". Folders
  of any depth are read, up to 400 folders and 5,000 files.

---

# Installing 5.7

1. **Supabase → SQL Editor → New query:** paste all of
   `supabase/apex-schema.sql`, press **Run**.
2. **New query:** paste all of `supabase/apex-progression.sql`, press **Run**.
3. **New query:** make yourself the admin (use your own username):

   ```sql
   insert into public.apex_admins (user_id)
   select user_id from public.profiles where username = 'YOUR_USERNAME'
   on conflict do nothing;
   ```
4. **Google Drive:** right-click the PYQ folder → **Share** → General access
   **Anyone with the link** → **Viewer**. Copy the link. Arrange it as
   `JEE Main / 2024 / file.pdf`, `JEE Advanced / 2023 / file.pdf`,
   `Topic-wise / Physics / Rotation / file.pdf`.
5. **GitHub:** upload the files from the zip (keep the folders), and let
   **Build Windows** run. Install the new build.
6. **In APEX (signed in as you):** open **PYQs** → **Admin: PYQ folder** →
   paste the folder link → **Save folder**. Every player's APEX now reads
   that folder.
7. **Home → Daily targets:** when you first set a reminder, press
   **Allow Windows notifications**.
