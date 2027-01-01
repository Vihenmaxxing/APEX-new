# APEX 5.6 — Cloud setup

APEX works fully without any of this. Until `src/cloud-config.js` is filled
in, Settings says cloud accounts are not set up, the header says
**ON THIS DEVICE**, and nothing is sent anywhere.

Setting up the cloud takes about 30–45 minutes and has four parts:

1. A Supabase project (accounts, sync, backups, PYQ catalogue).
2. An email sender, so players can receive password-reset codes.
3. Google Drive and a restricted API key (PYQ PDFs).
4. Putting two public values into APEX and building it.

## What goes where — read this first

| Value | Where it goes | Secret? |
|---|---|---|
| Project URL | `src/cloud-config.js` | No |
| `anon` / publishable key | `src/cloud-config.js` | No — designed to be public; every table is protected by row-level security |
| Drive API key (restricted, step 3) | `src/cloud-config.js` | Low risk — it can only read files you already shared publicly |
| `service_role` / secret key | **Only** in an environment variable on your computer when running `tools/pyq-admin.mjs` | **Yes. Full control of your project.** Never in the app, a commit, a screenshot or a chat |
| Database password | Your password manager | **Yes.** APEX never needs it |
| SMTP password (step 2) | Supabase dashboard only | **Yes** |

If the `service_role` key is ever exposed, rotate it in Supabase straight away.

---

## 1. Supabase project

1. Sign up at **supabase.com** and choose **New project**.
   - **Region:** the one nearest your players (for India, Mumbai).
   - **Database password:** generate one and store it in a password manager.
2. Open **SQL Editor → New query**. Paste the whole of
   `supabase/apex-schema.sql` and press **Run**. It should finish without
   errors. It can safely be run again after future updates.
3. In a **new query**, paste `supabase/apex-progression.sql` and press **Run**.
   This adds Apex Credits, challenges and the Apex Store. It must run after
   step 2, and it is also safe to run again.

   **Then, in another new query, paste `supabase/apex-5.8.sql` and press Run.**
   It holds the 5.8 challenge library and Apex Store, and must always run
   last (after `apex-progression.sql`, every time either is re-run).

   To change prices, rewards or challenges later, edit the lists in
   `apex-5.8.sql` and run it again. Players keep everything they already
   earned and own.
4. Open **Authentication → Sign In / Providers → Email**. Make sure Email is
   enabled, and set **Minimum password length** to at least 8.
5. **Email confirmation — choose one:**
   - **Keep "Confirm email" on** (recommended). New players must click a link
     in an email before signing in. This needs step 2.
   - **Turn it off.** Players can sign in immediately after creating an
     account. Password resets still need step 2.
6. Open **Project Settings → API** (in newer dashboards, **API Keys**). Copy
   the **Project URL** and the **anon / publishable** key for step 4.

### Free-plan limits worth knowing

These were Supabase's published limits in December 2026; check their pricing
page for current figures.

- 500 MB database. APEX stores each player's records plus about 15 days of
  backups. A typical player is well under 5 MB; the server refuses any single
  backup over 8 MB.
- **Free projects pause after a week with no activity.** APEX keeps working
  offline and simply queues changes. To bring the cloud back, open the
  dashboard and press **Restore project**.
- Free projects have no automatic database backups. This is why APEX keeps its
  own per-player cloud backups (Settings → Account & sync → Cloud backups).

---

## 2. Email sender (password-reset codes)

Supabase's built-in email service is for testing only. It sends only to
addresses on your Supabase team, a couple of times an hour, so players would
never receive their codes. Connect your own sender:

1. Get SMTP details from any provider. Brevo has a free tier, and a Gmail
   account with 2-step verification and an **app password** also works for a
   small number of players.
2. In Supabase, open **Authentication → Emails → SMTP Settings**, turn on
   **Enable custom SMTP**, and enter the host, port, username, password and
   sender address.
3. Open **Authentication → Emails → Templates → Reset Password** and replace
   the body with the template below, so the email contains the 6-digit code
   APEX asks for. APEX never uses the link.

```html
<h2>Reset your APEX password</h2>
<p>Your code is:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
<p>Enter it in APEX → Settings → Account &amp; sync → Forgot password.
If you did not ask for this, ignore this email.</p>
```

4. In **Authentication → Rate Limits**, check that the email limit suits the
   number of players you expect.

---

## 3. PYQ papers in Google Drive

The catalogue lives in Supabase; the PDFs live in Drive.

1. In Google Drive, create a folder such as **APEX PYQs**. Upload the PDFs.
2. Share the **folder** as **"Anyone with the link — Viewer"**. Players
   download papers directly, so the files must be readable without signing in.
   Do not put anything private in this folder.
3. Create the API key:
   - Open **console.cloud.google.com** and create a project, for example
     "APEX".
   - **APIs & Services → Library →** enable **Google Drive API**.
   - **APIs & Services → Credentials → Create credentials → API key.**
   - Edit the key. Under **API restrictions**, choose **Restrict key** and
     select only **Google Drive API**. Save.

   This key can only read Drive files that are already public. It cannot see,
   change or delete anything else.
4. Add papers to the catalogue from your computer:

```powershell
# Windows PowerShell — set the two values for this window only
$env:APEX_SUPABASE_URL = "https://YOUR-PROJECT.supabase.co"
$env:APEX_SERVICE_ROLE_KEY = "paste the service_role key here"

node tools/pyq-admin.mjs add --exam "JEE Main" --year 2025 --subject Physics --session January `
  --title "JEE Main 2025 — 22 Jan, Shift 1" --drive "https://drive.google.com/file/d/FILE_ID/view"

node tools/pyq-admin.mjs import papers.csv     # many at once
node tools/pyq-admin.mjs list
node tools/pyq-admin.mjs hide FILE_ID          # stop showing a paper
```

The CSV needs a header row: `exam,year,title,drive,subject,session,type,language,pages,size`.
Only `exam`, `year`, `title` and `drive` are required. `drive` can be the
share link or just the file id. Adding the same file again updates it rather
than duplicating it.

Only add papers you are allowed to share, such as papers published by the
exam body.

---

## 4. Turn the cloud on in APEX

1. Open `src/cloud-config.js` and fill in:

```js
window.APEX_CLOUD_CONFIG = {
  supabaseUrl: "https://YOUR-PROJECT.supabase.co",
  supabaseAnonKey: "the anon / publishable key",
  pyqDriveApiKey: "the restricted Drive API key",
  pyqDownloadUrl: "https://www.googleapis.com/drive/v3/files/{id}?alt=media&key={key}"
};
```

2. **Windows app:** `src-tauri/tauri.conf.json` already allows connections to
   `https://*.supabase.co` and `https://www.googleapis.com`. If you use a
   custom domain for Supabase, add it to `connect-src` there.
3. Commit and push. The existing GitHub workflows build Windows, Android and
   the PWA as before.

### Check that it works

1. Settings → Account & sync → **Create account**.
2. The header should change to **● SYNCED**.
3. Sign in on a second device with the same username. Your data should appear.
4. Use **Forgot password** and check the code arrives by email.

---

## How the pieces fit

- **Sign-up:** Supabase Auth creates the user. A database trigger creates the
  profile with the username and a random 10-digit Player ID; if the ID is
  taken, another is drawn.
- **Username login:** the app sends the username and password to
  `login_email_for_username`. It returns the account's email only if the
  password is correct, then the app signs in with that email. Eight failures
  in 15 minutes lock the username.
- **Sync:** `sync_push` and `sync_pull`. A change is applied only if it is
  newer than the copy on the server. Players can only touch their own rows,
  and only through these checked functions.
- **Backups:** `backup_create` (skips unchanged data; automatic backups at
  most once every 20 hours). Older than 15 days is pruned, but the three
  newest are always kept.
- **PYQs:** `pyq_papers` is readable by anyone and writable only with the
  `service_role` key.
- **Apex Credits:** `my_progression`, `claim_challenge`, `claim_starting_grant`
  and `purchase_item`. The balance exists only on the server; challenges are
  checked against the player's synced records; every gain and spend is in
  `credit_ledger` with the balance after it.
- **Finance exports** are never uploaded. They are saved on the device only.
