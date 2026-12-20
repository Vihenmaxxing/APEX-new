# APEX 5.6 — Part 1 of 5

Part 1 is everything in the 5.6 brief that runs entirely on the device and
needs no server, credentials or native Android code. Parts 2–5 (accounts and
cloud sync, Progression 2.0 and the Apex Store, the redesign and expanded
Settings, the Android alarm) build on top of it.

---

## Fixed: the study log was not being saved where APEX read it from

Not in the brief, but found while inspecting the project and confirmed in a
headless browser on a clean install.

`core.js` upgraded the `APEXDB` IndexedDB database to version 2 in 5.1.
`script.js` still opened it as version 1. Browsers refuse to open a database
at a lower version than it already has, so every launch threw a
`VersionError`, and the Study Logger silently fell back to `localStorage`
("Using backup browser storage." under the save button).

That left two copies of the study log:

| Store | Held | Shown by 5.1–5.5? |
|---|---|---|
| IndexedDB `studyRecords` | records from before the upgrade, and everything a backup import restored (imports always write here) | No |
| localStorage `apexStudyRecords` | everything logged since | Yes |

5.6 opens the shared version-2 connection and, on its first launch, copies
the localStorage records into IndexedDB:

- Records are matched on date + subject + chapter + minutes + creation time,
  so a record in both stores is kept once.
- Records keep their original ids where possible. XP awards are keyed by id,
  so nothing is awarded twice.
- Unusable entries (no date, no minutes) are skipped and counted, not copied.
- **Nothing is deleted from either store.** The localStorage copy stays as an
  archive and is still in every backup.
- A marker (`apexStudyMerge56`) records that the merge ran, so a record you
  delete later cannot come back from the archive. If any record fails to copy,
  the marker is not written and the merge is retried next launch.
- A save attempted in the first moments of a launch now waits for the study
  log to finish loading instead of landing in the wrong store.

If you have used APEX since 5.1, the first 5.6 launch may show older study
records reappearing. They are yours; the message under the Study Logger says
how many came back.

---

## Football — main position

- The main position is the position with the **most total minutes** across
  every football record. Ratings are not used. (5.1–5.5 actually used the
  number of sessions per position, not ratings, which was wrong for the same
  reason.)
- **Ties:** the tied position played most recently wins; if that is also
  equal, the one earlier in the position list.
- Sessions with no position recorded are no longer counted as a position
  called "Unrecorded". Their minutes are shown separately.
- Recomputed from the records on every render, so adding, editing or deleting
  a record updates it at once.
- New: minutes-by-position bars under the summary.
- The session rating system is unchanged.

## Study Logger and Subject Comparison

- **Paper Solving** was already in the Study Type list but nothing else knew
  about it. It now has a hint when selected and a confirmation line on save.
- **Subject Comparison:** the TESTS bar is removed. A **Paper Solving** bar
  sits at the bottom, below a divider, on the same scale as the subjects.
  Paper-solving minutes count towards their subject and the total **once**;
  the Paper Solving bar is a second view of those same minutes and is never
  added to any total. Hovering it lists the minutes by subject.
- **Time in Tests** card removed from the main Study page only. The Test
  Analytics page, its Time in Tests card, and your Test records are unchanged.
- Study Distribution, Weekly Trend and the consistency map are unchanged.
- **Edit study records** (new): subject, chapter, minutes, date, type and
  notes. The record keeps its id. Deleting a record now asks first.

## Special Days (replaces the calendar)

- Title, date, type (Birthday, Exam, Anniversary, Event, Other), optional
  description, and "Repeats every year" (on by default for birthdays and
  anniversaries).
- Upcoming list soonest first, with days remaining; a "Next up" card; past
  one-off days folded away; "Turns 18" / "26th anniversary" for yearly days.
- A yearly 29 February falls on 28 February in non-leap years.
- On the day, APEX shows a reminder the first time it is opened that day.
- The Home page's "next up" line now shows the next special day within 60 days.
- **The old planner:** its page and code are removed. Its storage key
  `apexEvents` is **not modified or deleted**, stays in every backup, and on
  the first 5.6 launch each event is copied into Special Days as a one-off day
  (exam events keep the Exam type; the old start/end time goes into the
  description). The copy is idempotent.

## Quotes

- Default quotes now live in **`src/quotes.txt`**, packaged with the app (Tauri
  bundles `src/`, Capacitor copies it, the service worker caches it). The 110
  quotes are identical to the 5.5 built-ins; this was checked line by line.
- **Settings → Quotes:** view, search, add, edit and delete any quote; choose
  defaults, your own, or both; restore defaults; import from / export to .txt.
- Your own quotes stay in `apexQuoteLibrary` (the original key). Edits to and
  removals of defaults are stored separately in `apexQuoteDefaultEdits`. An
  update that changes `quotes.txt` therefore never overwrites anything you
  made, and **Restore default quotes** never touches your own quotes.
- If `quotes.txt` is missing or unreadable, the last good copy is used; on a
  first launch with neither, a short emergency set. Malformed lines are skipped
  and counted.
- The Home card's import button is replaced by "Manage quotes", which opens
  Settings at the Quotes section. The quote library card is removed from the
  Progression page.

## Finance export

Two separate options in a new **Export** section of the Finance page. Both
save a file to the device through a download link. Neither makes any network
request.

- **Full backup (JSON)** — `apex-finance-YYYY-MM-DD.json`: format marker
  `apex-finance`, `schemaVersion: 1`, app version, timezone, currency, summary
  (count, money in/out, balance, date range), categories, opening balance,
  every entry (id, type, amount, category, note, date, createdAt) oldest first,
  and an FNV-1a integrity value. The file is validated **after serialising**
  and before it is saved; `ApexFinance.validateFinanceExport()` is the
  validator a future restore will use.
- **Spreadsheet (CSV)** — `apex-finance-YYYY-MM-DD.csv`: columns Date, Type,
  Category, Amount, Signed amount, Note. RFC 4180 quoting, CRLF line endings,
  UTF-8 with a byte-order mark so Excel shows ₹ and non-English notes
  correctly. Amounts are plain numbers with two decimals. Notes that a
  spreadsheet would run as a formula are prefixed with an apostrophe.

## Other

- Version is 5.6 / 5.6.0 in `index.html`, `platform.js`, `sw.js`,
  `tauri.conf.json` and `Cargo.toml` (they disagreed: 5.4, 5.5, 5.5.0, 5.1.0).
- Backups now include `apexSpecialDays`, `apexSpecialDaysMeta`,
  `apexQuoteDefaultEdits` and `apexStudyMerge56`; Special Days merge by id.
- The app descriptions in `tauri.conf.json` and `manifest.webmanifest` no
  longer mention a calendar.

---

## Files

### Modified

| Path | Change |
|---|---|
| `src/script.js` | study database fix and merge; record editing; Paper Solving bar; football main position; day planner removed; rollover updated |
| `src/quotes.js` | rewritten: reads `quotes.txt`, separate edit store, management UI for Settings |
| `src/finance.js` | Export section, JSON and CSV builders, validator |
| `src/platform.js` | backup keys and shapes for 5.6 data; Quotes in Settings; app version |
| `src/index.html` | Special Days page and tile; Time in Tests card removed; quote card; script tag; version |
| `src/modules.css` | styles for every new element (appended; nothing existing changed) |
| `src/sw.js` | build `apex-5.6.0`; precaches `specialdays.js` and `quotes.txt` |
| `src/manifest.webmanifest` | description |
| `src-tauri/tauri.conf.json` | version 5.6.0; description |
| `src-tauri/Cargo.toml` | version 5.6.0 |
| `tests/README.md` | how to run the Part 1 suite |

### New

| Path | Contents |
|---|---|
| `src/specialdays.js` | Special Days module |
| `src/quotes.txt` | the 110 default quotes |
| `tests/suite_56_part1.py` | Part 1 verification suite |
| `docs/CHANGELOG-5.6.md` | this file |

### Configuration

None. No new dependencies, environment variables, backend or database
changes. The IndexedDB schema is unchanged (still version 2); the study
merge is a data migration inside it.

## Installing Part 1

1. Replace the files above in your repository (or unzip the full project).
2. Commit and push. The existing GitHub workflows build Windows, Android and
   the PWA unchanged.
3. Local check: `cd src && python3 -m http.server 8000`, open
   `http://localhost:8000`.
4. Tests: `pip install playwright && playwright install chromium`, then
   `python3 tests/suite_56_part1.py` (it serves `src/` itself).

---

## Test report — Part 1

**113 of 113 checks pass** in headless Chromium, timezone Asia/Kolkata, at
desktop (1440 px) and phone (390 px) widths.

| Area | Checks | What is covered |
|---|---|---|
| Clean launch | 9 | IndexedDB used (no fallback), no boot failures or page errors, quotes from the file, Special Days tile, calendar gone, version |
| Study migration | 9 | a real 5.5 state (records split across both stores): merge, duplicate and invalid skipped, ids kept, archive untouched, no XP awarded, no duplication on reload, deleted records stay deleted |
| Paper Solving | 15 | the exact example (Maths 10 h + 7 h paper = 17 h; Paper Solving bar; total counted once), bar position and scale, TESTS bar gone, Time in Tests card gone from Study only and still on Test Analytics, distribution unchanged, editing through the UI and after reload |
| Football | 8 | the brief's example; ratings and session counts ignored; delete, tie and edit; reload; no "Unrecorded" position |
| Special Days | 23 | calendar copy (idempotent, original untouched), countdown maths incl. 29 Feb, year boundary and past dates, create / edit / validate / delete via the form, persistence, ordering, Home line |
| Quotes | 21 | legacy quotes kept, Settings placement, add, duplicate refusal, edit and delete defaults, persistence, restore defaults, missing file, no file and no cache, malformed file, service worker caches the file |
| Finance export | 22 | JSON structure, values, balance, ordering, validation, tamper / hand-edit / newer-version handling; CSV BOM, CRLF, headers, ordering, number format, negatives, commas, quotes, line breaks, Unicode, formula neutralising; **no network requests** |
| Backups | 2 | new keys included; validator accepts and counts them |
| All pages | 4 | all 10 pages open without errors, no sideways scrolling, desktop and phone |

Screenshots of every new screen at both widths were reviewed by eye; two
layout faults found that way were fixed (a heading style leak and a
stretched checkbox on phones).

### Not tested here

- **The Windows (Tauri) and Android builds.** This environment cannot build
  or run them. The code paths are the same web code, and `fetch("quotes.txt")`
  is a same-origin request in both, but please confirm on your PC that:
  quotes say "read from the quotes file" in Settings → Quotes; the study log
  no longer says "Using backup browser storage"; and the Finance exports save
  a file.
- **Downloads on Android.** Finance exports, like the existing backup export,
  use a browser download link. The Capacitor Android WebView does not save
  such downloads without native help. This is not new in 5.6 (the backup
  export has the same limitation) and is fixed in Part 5, which adds the
  native Android project.
- The old `tests/suite.py` still targets 5.1 (it expects the Monaco page,
  removed in 5.2), so it was not used.

---
---

# APEX 5.6 — Part 2 of 5: accounts, cloud sync, backups, PYQ library

Setup instructions: **docs/CLOUD-SETUP.md**. Until `src/cloud-config.js` is
filled in, APEX behaves exactly as it did after Part 1. This was tested: no
network requests are made, and the header says **ON THIS DEVICE**.

## Architecture

| Need | Where it lives | Why |
|---|---|---|
| Accounts, passwords, password reset | Supabase Auth | Proper bcrypt password storage, sessions and reset codes, without writing a password system from scratch |
| Player data, sync, backups | Supabase Postgres, row-level security | Each player can read only their own rows; every write goes through a checked server function |
| PYQ catalogue | Supabase table, public read-only | Browsable signed in or not; only the admin script can change it |
| PYQ PDFs | Google Drive, files shared by link, read with a Drive-only API key | Free, large storage; no Google credentials in the app |

**Why Google Drive is not used for player data.** A Drive service account
cannot own files (Google requires a paid Workspace shared drive for that),
and Drive has no per-record merging, no row-level separation between
players, and no transactions. Sync conflicts, data separation and protected
balances would all be impossible to enforce.

## What players get

- **Accounts.** Username, password and an email used only for password resets.
  Usernames are 3–20 letters, numbers or `_`, unique regardless of capitals,
  and some names are reserved. Sign in with the username or the email.
- **Player ID.** A random 10-digit number, first digit 1–9, created by the
  server from a cryptographic source. Players cannot choose or change it, and
  collisions are retried. It is hidden in Settings until **Show** is pressed.
- **Password reset** with a 6-digit emailed code, entered inside the app.
- **Brute-force protection.** Eight wrong passwords lock that username for
  15 minutes. Unknown and real usernames take the same time to answer, so
  timing does not reveal which usernames exist.
- **Sync** of study records, tasks, habits and habit logs, fitness (including
  football), XP and its history, test scores, finance entries and settings,
  Special Days, the old planner archive, personal quotes, quote edits and
  preferences, alert preferences, and the watch face.
  - Each record syncs on its own.
  - A change applies only if it is newer than the server's copy.
  - Deletions reach devices that were offline.
  - Changes are timestamped when they happen, even offline.
  - Device clocks are corrected to the server's.
- **Offline first.** Nothing waits for the network. Changes queue and sync on
  reconnect, on any change, when APEX comes back to the foreground, and every
  3 minutes.
- **Sync status** in the header: ON THIS DEVICE, NOT SIGNED IN, SYNCED,
  SYNCING, OFFLINE, SYNC ERROR or ACTION NEEDED. Click it to open the account
  section.
- **One device, one player.**
  - A device with existing data asks before adding it to an account.
  - Another player cannot sign in and receive the data already on the device.
  - Switching player is refused while the current player has unsynced
    changes, and takes a local snapshot first.
- **Signing out** affects only this device and keeps its data.
- **Cloud backups.**
  - An automatic backup after syncing, at most once every 20 hours, and only
    when something changed.
  - Manual **Back up to cloud now**.
  - About 15 days kept, but the three newest are never deleted.
  - Restore (merge or replace) validates the backup first, saves a
    "pre-restore" cloud copy, then reloads APEX.
- **PYQ library** (the Home tile is now enabled): filter by exam, subject and
  year; search; download; read inside the app; remove. Downloads are
  checked to be real PDFs and kept on the device for offline use.
- **XP across devices.** XP is counted per device and merged, so XP earned on
  two devices, even separately before linking, adds up correctly and is
  never doubled.

## Files

### New

| Path | Contents |
|---|---|
| `supabase/apex-schema.sql` | Tables, row-level security, Player ID trigger, username login, sync, backups, PYQ catalogue |
| `src/cloud-config.js` | The two public values (empty by default) |
| `src/cloud.js` | Session handling, accounts, sync engine, cloud backups, header status, Settings → Account & sync |
| `src/pyq.js` | PYQ library page and offline downloads |
| `tools/pyq-admin.mjs` | Adds and manages papers from your computer |
| `docs/CLOUD-SETUP.md` | Setup guide |
| `tests/cloud/stack.py` | Runs real Postgres 16, Supabase Auth and PostgREST locally for testing |
| `tests/cloud/test_database.py` | 65 checks |
| `tests/cloud/test_app_sync.py` | 65 checks, two devices |
| `tests/cloud/test_admin.py` | 8 checks |

### Modified in Part 2

| Path | Change |
|---|---|
| `src/index.html` | Scripts, PYQ page, enabled PYQ tile, router, header status |
| `src/script.js` | New study records get a global `uid` |
| `src/xp.js` | Keeps per-device XP counts; study XP keyed by `uid` |
| `src/modules.css` | Account, status and PYQ styles (appended) |
| `src/sw.js` | Precaches the three new scripts |
| `src/manifest.webmanifest`, `src-tauri/tauri.conf.json` | Descriptions; Windows app may connect to Supabase and the Drive API, and show PDFs |

### Configuration

- **Dependencies:** none added to the app. The admin script needs Node 18 or
  newer; the tests need Python with Playwright.
- **Environment variables:** `APEX_SUPABASE_URL` and `APEX_SERVICE_ROLE_KEY`,
  for the admin script only.
- **Database:** run `supabase/apex-schema.sql` once. It is safe to re-run.

## Bugs found and fixed while testing Part 2

1. `ApexStore` only reports failed writes, so sync was never told about
   changes. Successful writes of synced data are now observed.
2. Offline edits were timestamped at reconnection, so an older offline edit
   could beat a newer one. They are now timestamped when made.
3. On a device's first sync, its settings and XP could replace the account's.
   They are now downloaded and merged before anything is pushed.
4. A cloud restore did not reload APEX, so modules' old in-memory data could
   overwrite the restore. It now reloads.
5. Signing out used Supabase's default "global" logout, which signed the
   player out on **every** device. It now signs out only this one.
6. After signing out, the form reopened on the wrong tab.
7. Account messages (such as "Password changed") were erased when the sync
   status updated.
8. The PYQ summary line did not count a paper just downloaded.

## Test report — Part 2

**138 of 138 checks pass** against a local stack built from the same
components Supabase runs: PostgreSQL 16, Supabase Auth v2.199 and
PostgREST 16.8. The Part 1 suite was re-run: 113 of 113. The only things
substituted in the tests were the configuration values (pointed at the local
stack) and the Google Drive download (a local PDF, as this machine cannot
reach Google).

| Suite | Checks | Covers |
|---|---|---|
| Database | 65 | Player IDs and collisions; usernames; username login, timing and lockout; password reset by code; data separation (reading, writing, deleting, other players' rows, anonymous access); sync rules (newer wins, older refused and the newer copy returned, ties, future clocks, tombstones, unknown collections, size and batch limits, paging); backups (dedupe, 20-hour rule, retention keeping the newest 3, 8 MB limit); PYQ access |
| App, two devices | 65 | Unconfigured APEX unchanged; sign-up with existing data; consent before upload; username sign-in on a second device; data arriving in every module's memory; offline edits and deletions; reconnecting; conflicts; XP from separate and simultaneous use; one device, one player; cloud backup, dedupe and restore; expired sessions; password reset through the form; lockout message; PYQ browse, filter, download, offline open, remove, non-PDF refused; no secrets shipped; tokens never in backups |
| Admin script | 8 | Refuses without a key; Drive links; update instead of duplicate; CSV import; hide and show; bad ids |

### Needs your setup before it can be tried for real

- Everything in `docs/CLOUD-SETUP.md`. Live Supabase, real email delivery and
  real Google Drive downloads cannot be reached from this environment.

### Known limitations

- **XP reset.** Resetting XP on one device does not reset it on others; the
  higher count comes back from the cloud. Part 3 moves XP and Apex Credits to
  the server, which fixes this.
- **Simultaneous edits.** A change is timestamped within about a second of
  being made, so two edits of the same record on two devices less than a
  second apart are settled by device rather than by the exact moment.
- **Android.** PYQ downloads work, but Android's WebView cannot show a PDF
  inside the app; "Save a copy" may also need the native work in Part 5. The
  Android build was not tested here.
- **Windows app** was not built here. The network rules for it were updated
  and are checked by a test, but please confirm sign-in and sync on your PC.
- **Free Supabase projects pause after a week of inactivity.** APEX queues
  changes until the project is restored from the dashboard.

---
---

# APEX 5.6 — Part 3 of 5: Progression 2.0, Apex Credits, the Apex Store

Setup: run `supabase/apex-progression.sql` after `apex-schema.sql`
(docs/CLOUD-SETUP.md, step 1.3). Without the cloud set up, APEX works as
before: the Rewards page explains that an account is needed, the Store can
be browsed once the cloud is configured, and every reward stays locked.

## How it works

- **EXP** is the existing XP engine, unchanged: your total, level and history
  carry over. It stays on the device and syncs, because most EXP comes from
  on-device actions the server never sees. Some rewards unlock automatically
  by level (Arctic at 5, Midnight Gold at 10, the Gold icon at 15).
- **Apex Credits** exist only on the server. Players cannot write the wallet,
  the history, their items or their claims; the server adds credits only after
  checking a challenge against the player's synced records. Every gain and
  spend is recorded with the balance after it.
- **Starting grant** for existing players, paid once: 2 credits per study
  hour (up to 300), 3 per workout (up to 200) and 15 per level above 1 (up to
  200), capped at 600 in total. It is claimed automatically after the first
  sync.
- **Challenges**, both kinds:
  - **Rotating:** 3 daily and 3 weekly challenges, one each for study, fitness
    and habits. They are the same for every player and change each day or
    each week, using the player's own timezone.
  - **Milestones:** 14 lifetime goals. Five of them also unlock an analytics
    module or a theme for free.
- **Rewards scale with difficulty.** Daily challenges pay 5 / 10 / 15, weekly
  ones 20–60 and milestones 30–300. A player who studies and trains most days
  earns roughly 150–250 credits a week, so a theme costs about a week and an
  analytics module two to three weeks.
- **Safe, sustainable fitness.**
  - Weekly fitness challenges ask for training **days**, at most 4 a week,
    with rest in between, and at most 12 km of running. There is never a
    volume target beyond that.
  - Logging rest days earns rewards too.
  - The Training load module warns when a week jumps well above your usual.
- **Self-reported data is capped** when it is counted: a study session counts
  up to 16 hours, a run up to 60 km and a football session up to 150 minutes.
  Test sessions never count as study time.
- **The Apex Store** (◆ button in the header, and a Home tile) sells:
  - 7 colour themes
  - 3 UI styles: Soft corners, Compact, Frosted glass
  - 4 app icons
  - 5 advanced analytics modules

  Each item shows its name, description, price, and whether it is owned or
  locked (and why). Themes, styles and icons can be **previewed**; a preview
  is never saved and ends when you leave the page, press End preview, or
  after 90 seconds. Owned items have **Use**. Items you already own cannot be
  bought again.
- **The five original themes stay free.** Locked reward themes appear in
  Settings with a lock. Settings also has a new **Style & icon** card.
- **App icons** change the browser-tab icon and, in the Windows app, the
  window and taskbar icon. The Android home-screen icon comes in Part 5; iOS
  and the web app cannot change an installed icon.
- **Advanced analytics.** Basic analytics are unchanged and free. The new
  **Fitness → ADVANCED ◆** tab and **Study → Study Insights** show each module
  when owned, and otherwise a preview of what it contains and how to unlock it
  (buy it, or reach the milestone, with your percentage so far):
  - **Training load & consistency:** training days per week (12 weeks), your
    streak of weeks with 3+ days, rest days, and this week compared with your
    usual week.
  - **Strength progress:** sessions per exercise, best set with date, first →
    latest reps, and a recent-sessions chart.
  - **Endurance insights:** km per week, average, longest, fastest pace, and
    pace trend (runs and rides).
  - **Football insights:** minutes, sessions and rating by position; match
    versus training; rating trend.
  - **Study insights:** a 28-day consistency score, average session length,
    best weekdays, and the study-type mix per subject (including Paper
    Solving).
- **History** tab: every credit gained and spent.
- **Fixed from Part 2:** resetting XP on one device now resets it on every
  device. The reset is timestamped and the newer reset wins.

## Files

### New

| Path | Contents |
|---|---|
| `supabase/apex-progression.sql` | Wallet, credit history, Store, challenges, claims; checks; catalogue and challenge lists |
| `src/progression.js` | Rewards page, claiming, buying, previews, applying owned themes, styles and icons, the Settings card, the header balance |
| `src/analytics-advanced.js` | The five advanced analytics modules and the locked previews |
| `src/icons/rewards/*.png` | Ember, Glacier, Mono and Gold icons (64, 192 and 512 px) |
| `tests/cloud/test_progression.py` | 51 server checks |
| `tests/cloud/test_rewards_app.py` | 51 app checks |

### Modified in Part 3

| Path | Change |
|---|---|
| `src/index.html` | Rewards page, Home tile, header ◆ button, Study Insights section, scripts, router |
| `src/platform.js` | 7 reward themes; ownership check for the signed-in player; locked themes in the picker |
| `src/script.js` | Fitness ADVANCED ◆ tab |
| `src/cloud.js` | An XP reset now wins over older totals |
| `src/xp.js` | Records when XP is reset |
| `src/modules.css` | Reward themes, UI styles, Rewards page and analytics styles (appended) |
| `src/sw.js` | Precaches the new scripts and icons |
| `src-tauri/capabilities/default.json` | Permission to change the window icon |
| `src-tauri/Cargo.toml` | `image-png` feature, so a PNG can be set as the window icon |
| `tests/cloud/stack.py` | Loads the progression schema |
| `docs/CLOUD-SETUP.md` | Step 1.3 |

## Bugs found and fixed while testing Part 3

1. The page router is defined after the rewards module loads, so leaving the
   Rewards page by the router did not end a preview. It is now wrapped once
   the page has loaded.
2. Store theme cards showed no colour swatches (`APEX_THEMES` is not a
   `window` property).
3. Every bar in the advanced charts collapsed to 2 px. The columns didn't
   fill the chart height, so percentage heights had nothing to measure
   against. Only the screenshot review caught this; a test now measures the
   rendered bars.
4. Owned analytics modules had no button to open them.

## Test report — Part 3

**102 of 102 new checks pass**, against the same local stack (PostgreSQL 16,
Supabase Auth, PostgREST). Everything earlier was re-run: Part 1 113/113,
Part 2 database 65/65, two devices 65/65, admin 8/8. **Total: 353 checks,
all passing.**

| Suite | Checks | Covers |
|---|---|---|
| Server | 51 | No direct writes to the wallet, history, items or claims; the internal credit function and the metric function cannot be called by players; rotation (one per area, changes daily, the same for everyone); paying only when done and only once, including 6 simultaneous claims; unlocks; tests excluded from study time; per-record caps; malformed records ignored; the grant formula, once only (also simultaneously) and the 600 cap; purchases (insufficient, owned, level-only, unknown, simultaneous purchases can't overspend); history adds up to the balance; level unlocks; privacy; timezones; re-running the file |
| App | 51 | Without cloud: locks, previews, free themes, basic analytics; the grant and its message; claiming; unlocks; readable progress; previews that change nothing and end when leaving; buying and using a theme, style and icon, which survive a restart; unaffordable items; owned items can't be rebought; tampering with the device cache changes nothing on the server and is undone on refresh; unlocked analytics from real records, including measured bar heights; study insights; history; offline; signing out removes rewards and credits from view; XP reset carries across devices |

### Known limitations

- **Self-reported records.** The server checks challenges against synced
  records but cannot know whether a session really happened. Per-record and
  per-day caps limit what made-up entries can earn.
- **Unlocked items on the device.** These are kept in a local cache for
  offline use. Someone editing that cache could display a locked theme or
  analytics module **on their own device** until the next refresh replaces it.
  Their balance, purchases and history on the server cannot be changed that
  way (tested).
- **Claiming is manual.** Daily and weekly challenges are claimed with a
  button; an unclaimed daily challenge expires at midnight (local time).
- **Windows window icon.** It uses Tauri's `setIcon`, which needed a new
  permission and the `image-png` feature. It could not be built or tried here.
- **Android home-screen icon:** Part 5.

---
---

# APEX 5.6 — Part 4 of 5: Apple-inspired redesign and expanded Settings

## Your choices

Dark only; capitals only for the APEX logo and page titles; Home tiles **plus**
a sidebar (wide screens) and a tab bar (phones).

## What changed

- **A design layer, `src/design.css`,** loaded after every other stylesheet. It
  changes how APEX looks, not what it does. The older stylesheets are untouched,
  so the redesign can be removed by deleting one line from `index.html`.
- **System font everywhere:** SF on Apple devices, Segoe UI on Windows, Roboto
  on Android. Nothing downloads, so it works offline.
- **One consistent look across every screen:**
  - one type scale, one spacing rhythm, 18 px card corners, 11 px control
    corners, pill-shaped tabs and chips
  - calmer card surfaces; the old grid texture and the `//` heading prefixes
    are gone
- **Consistent controls:**
  - primary, secondary (translucent) and destructive buttons
  - hover, press, disabled and keyboard-focus states for every button
  - inputs with a clear focus ring
- **Motion:** pages fade in over 0.24 s, and cards lift slightly on hover. All
  of it switches off when the device asks for reduced motion.
- **Every theme still applies.** All 12 themes drive the new colours: the 5
  free ones and the 7 reward themes.
- **Sentence case:**
  - 371 labels were converted from capitals by `tools/sentence-case.py`:
    339 in plain strings and HTML, and 32 inside HTML template strings.
    The script keeps acronyms (XP, SAP, PYQs, OCR …) and leaves values such
    as `POST`, `UTC`, `YYYY-MM-DD` and `APEXDB` alone.
  - A further 20 were changed by hand: 9 labels in template strings, 7 runtime
    `toUpperCase()` calls, and the 4 "Delete" buttons.
  - The APEX logo and the page titles keep their capitals.
- **Navigation:**
  - **Wide screens (1100 px and up):** a sidebar with all 12 sections, grouped
    under Track, Plan and prepare, and You.
  - **Phones and tablets:** a tab bar with Home, Study, Fitness, Rewards and
    **More**. More opens a sheet with the other eight sections; it closes on
    Escape, by tapping outside, or by choosing a section.
  - The current page is marked in the sidebar and tab bar (`aria-current`),
    whether you got there from the sidebar, a Home tile, or ← Home. The Home
    tiles are unchanged.
- **Settings is reorganised into six sections,** with a section list (left on
  desktop, a scrolling row of chips on phones):
  - **Account & sync:** account, Player ID, sync status, cloud backups and
    restore (as in Part 2).
  - **Appearance:** theme, UI style and app icon.
  - **Rewards** (new): all 7 reward themes, each with what unlocks it (level,
    milestone or price), a Preview button that never saves, and Use for owned
    ones.
  - **Quotes:** as in Part 1.
  - **Data & backups:** export and import.
  - **About** (new): version, where APEX is running, cloud status, and where
    your data is.
  - The **Alarm** section arrives in Part 5, together with the alarm itself.
- **Smaller fixes:**
  - The PYQ page no longer repeats "needs the APEX cloud" twice.
  - Style and icon options show their real names even when the Store hasn't
    loaded.

## Bugs found and fixed while testing Part 4

1. Grouping Settings into sections would have made the Account and Style & icon
   cards duplicate themselves when they redrew; they now replace themselves
   wherever they are.
2. The tab bar's phone styling also caught the Settings section list.
3. A card heading that repeats its section title was hidden only until that
   card redrew itself; it is now hidden by section in CSS.
4. Header pills wrapped onto two lines on phones.

## Files

| New | |
|---|---|
| `src/design.css` | the design layer |
| `src/nav.js` | navigation state, the More sheet, the Settings sections, the Rewards and About cards |
| `tools/sentence-case.py` | the one-off label conversion (safe to run again) |
| `tests/suite_56_part4.py` | 37 checks |

| Modified | |
|---|---|
| `src/index.html` | sidebar, tab bar and More sheet markup; design.css and nav.js; sentence-case labels |
| `src/script.js`, `xp.js`, `platform.js`, `finance.js`, `tests.js`, `cloud.js`, `pyq.js`, `progression.js`, `specialdays.js`, `quotes.js`, `analytics-advanced.js` | sentence-case labels |
| `src/platform.js` | IDs on the Theme and Export & import cards; picker shows names as written |
| `src/cloud.js`, `src/progression.js` | cards replace themselves wherever they are |
| `src/sw.js` | precaches design.css and nav.js; build `apex-5.6.0-p4` |
| `tests/suite_56_part1.py`, `tests/cloud/test_app_sync.py`, `tests/cloud/test_rewards_app.py` | label checks ignore capitalisation |

## Test report — Part 4

**37 of 37 new checks pass.** Every earlier suite was re-run against the
redesign: Part 1 113/113, Part 2 65/65 (database), 65/65 (two devices) and
8/8 (admin), Part 3 51/51 (server) and 51/51 (app). **390 checks in total, all
passing.**

The new suite covers:

- **Type and capitals:** design.css loads last; the system font is used; the
  logo keeps its capitals; no capitalised labels on any of the 12 pages or 6
  fitness tabs; only page titles are styled in capitals.
- **Sidebar:** placement, all 12 sections, content beside it, the current page
  marked from the sidebar, from ← Home and from the Home tiles.
- **Settings:** the six sections in order, each card in its section, no
  duplicates after repeated redraws, repeated headings hidden, reward themes
  with unlock rules, previews that never save, About, the section list.
- **Accessibility:** a visible keyboard focus ring; text contrast measured at
  least 4.5:1 for labels and secondary text; no animation with reduced motion.
- **Phone:** the tab bar layout, 44 px touch targets, the last card not hidden
  behind the tab bar, the More sheet (open, choose, Escape, tap outside), tabs
  marking the current page, no sideways scrolling on any page, header pills on
  one line.

Every page was also reviewed by eye in screenshots at 1440 px and 390 px.

### Not tested here

- The real system fonts on Windows (Segoe UI) and Android (Roboto); the
  headless browser renders its own fallback.
- The Windows (Tauri) and Android builds.

---
---

# APEX 5.6 — Part 5 of 5: Android alarm, Android downloads and PDFs

Full guide, including what to check on a real phone: **docs/ANDROID-ALARM.md**.

## The alarm (Android app only)

- **Rings on time** with APEX closed and the phone locked, using Android's own
  alarm-clock scheduling. It comes back after a restart, a time or timezone
  change, and an APEX update.
- **Stops only after three maths questions are answered correctly**, on a
  full-screen screen shown over the lock screen.
  - A wrong answer shows the right one and gives a new question; your progress
    is kept.
  - Recently asked questions are not repeated.
  - Back does nothing while an alarm rings.
  - Difficulty: easy, medium or hard.
- **Options:**
  - time, label and repeat days (weekdays, every day, once, or any days)
  - sound: the phone's alarm sound, two original APEX tones, any phone sound,
    or your own audio file, with preview
  - vibrate, and start quietly then get louder
  - snooze: off by default, or 5 or 10 minutes, at most 1–3 times
  - **Test in 10 seconds** and **Try the questions**
- **Safety:** a ringing alarm stops after 15 minutes and leaves a "missed alarm"
  notification. A sound that can't be played falls back to an APEX tone, never
  to silence.
- **Settings → Alarm** (a new section after Quotes): a checklist of what the
  phone needs (notifications, exact alarms, full-screen alarm, battery), each
  with a button that opens the right Android screen and turns green when you
  come back. Then your alarms, with an on/off switch, Edit and Delete, and when
  each one rings next.
- **Windows, browsers and iPhone:** Settings → Alarm explains where the alarm
  works and why not here. No controls are shown that cannot work.
- Alarms belong to the phone they are set on and are **not** synced.

## Android downloads and PDFs

Android's web view cannot save downloads or show PDFs by itself, so on Android:

- Every download is saved to **Downloads/APEX**: finance JSON and CSV, full
  backups, quote exports, and PYQ "Save a copy". These did nothing on Android
  before.
- PYQ papers open in the phone's PDF viewer.

## Fixed while testing Part 5

1. **The app was zoomed out on phones.** With data in it, the Finance page was
   604 px wide on a 390 px screen: a chart's minimum height gave it a hidden
   minimum width, and its grid column could not shrink. Phone browsers then
   zoom the whole app out. Grid and flex children may now shrink, and charts
   never exceed their container. The Part 4 suite now measures every page on an
   emulated phone **with realistic data**, which is how this was caught; the
   earlier check used a desktop-style browser and empty pages.
2. **Two calls that would have crashed Android 6** (`areNotificationsEnabled`,
   and `List.removeIf`) were found by compiling against the Android 6 API, and
   are now guarded or replaced.
3. **On the night clocks go back,** an alarm at a time that happens twice
   would have rung at the second one. It now rings at the first.
4. **Settings → Data & backups** still said nothing in APEX is uploaded, which
   stopped being true with cloud sync. It now describes the export file only.

## Files

### New

| Path | Contents |
|---|---|
| `android-plugins/apex-alarm/package.json`, `index.js` | The local Capacitor plugin package |
| `android-plugins/apex-alarm/android/build.gradle` | Mirrors Capacitor 7's own library build (AGP 8.7.2, Java 21, SDK 23–35) |
| `android-plugins/apex-alarm/android/src/main/AndroidManifest.xml` | Permissions, receivers, the foreground service and the maths screen, merged into the app |
| `android-plugins/apex-alarm/android/src/main/java/com/vihenmaxxing/apex/alarm/*.java` | `Alarm`, `AlarmStore`, `AlarmTime`, `AlarmMath`, `AlarmScheduler`, `AlarmReceiver`, `BootReceiver`, `AlarmService`, `RingActivity`, `ApexAlarmPlugin` |
| `android-plugins/apex-alarm/android/src/main/res/raw/apex_pulse.wav`, `apex_rise.wav` | Two original tones, generated for APEX |
| `android-plugins/apex-alarm/test-jvm/AlarmLogicTest.java` | 31 checks of the timing and maths logic |
| `src/native.js` | The Android bridge: downloads to Downloads/APEX, opening files |
| `src/alarm.js` | Settings → Alarm |
| `docs/ANDROID-ALARM.md` | Guide |
| `tests/suite_56_part5.py` | 41 checks |

### Modified

| Path | Change |
|---|---|
| `.github/workflows/android.yml` | Installs the plugin; fails the build if it is missing |
| `src/index.html` | `native.js` and `alarm.js` |
| `src/nav.js` | The Alarm section in Settings |
| `src/pyq.js` | Opens papers in the phone's PDF viewer on Android |
| `src/design.css` | Alarm styles; phone-width fix |
| `src/platform.js` | Data & backups wording |
| `src/sw.js` | Precaches `native.js` and `alarm.js` |
| `tests/suite_56_part4.py` | Phone width with real data; seven Settings sections |

### Configuration

None for you. The Android workflow installs the plugin itself, and no secrets
or keys are involved.

## Test report — Part 5

| What | Result | How |
|---|---|---|
| Alarm timing and maths logic | **31/31** | On a JVM: once, repeat days, all 127 day combinations, the new year, leap day, both daylight-saving changes, invalid times; 3,000 questions per difficulty checked by an independent evaluator; no repeats; answer parsing |
| Native code compiles | **Yes** | Against the real Android API 35 library and Capacitor 7.6.11's own JSON and annotation classes (`Plugin`, `PluginCall` and `ActivityResult` stubbed to their real signatures) |
| Android 6 safety | **Yes** | Compiled against the Android 6 (API 23) library; every newer call is guarded by a version check |
| Settings → Alarm and Android files | **41/41** | Headless Chromium; on "Android" the native plugin is a **test double** that records what the screen asks Android to do |
| Design (Part 4 suite) | **38/38** | Now includes phone width with realistic data on every page |
| Everything earlier | **Pass** | Part 1 113/113, two-device sync 65/65, rewards 51/51. The database (65), admin (8) and progression (51) suites cover server code Part 5 does not change. |

**Total across all five parts: 463 automated checks (113 + 65 + 8 + 65 + 51 + 51 + 38 + 41 + 31), all passing.**

### Not tested here, because this environment cannot build or run Android

- Building the APK. The workflow change and the Gradle file mirror Capacitor
  7's own, but only your GitHub run will prove it.
- An alarm actually ringing: the sound, vibration, lock-screen screen, and
  surviving a restart.
- Saving to Downloads/APEX and opening PDFs on a phone.
- Manufacturer battery restrictions (Xiaomi, Oppo, Vivo and others).

docs/ANDROID-ALARM.md lists the six checks to do on your phone.


---

# APEX 5.6 — design update: hide the sidebar

On wide screens (the Windows app, or a browser 1100 px or wider), the sidebar
can now be hidden to give the pages more room.

- A button at the top of the sidebar hides it, or press **Ctrl+B**. The same
  button (or Ctrl+B again) brings it back.
- Hidden, the sidebar narrows from 236 px to a 68 px rail of icons, so every
  section is still one click away. Hovering an icon shows its name, and the
  current page is still highlighted. Group names become thin dividers.
- Pages widen by 168 px straight away, with a short slide (none when the
  device asks for reduced motion).
- APEX remembers the choice on this device (`apexSidebarCollapsed`). It is not
  synced or included in backups, because it is a per-screen preference.
- Ctrl+B does nothing while typing in a box.
- Phones are unchanged: the tab bar has no hide button.

Files: `src/index.html` (the button), `src/design.css` (rail styles),
`src/nav.js` (button, Ctrl+B, remembering the choice),
`tests/suite_56_sidebar.py` (new, 20 checks), `tests/README.md`, this file.

Tests: hide-sidebar suite 20/20; Part 4 design and navigation suite 38/38;
Part 1 suite 113/113. Tested in headless Chromium, not on the Windows build.
