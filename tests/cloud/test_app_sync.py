"""APEX 5.6 Part 2 — the real app on two simulated devices (two separate
browser profiles) against a real local Supabase stack (stack.py).

The only thing substituted is configuration: cloud-config.js is served with
the local stack's URL and anon key instead of empty values. The Google Drive
download is served from a local PDF, because this machine cannot reach
Google; everything else is the shipped code talking to real Postgres,
Supabase Auth and PostgREST.

    python3 tests/cloud/test_app_sync.py
"""
import functools, json, os, pathlib, re, sys, threading, time, uuid
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import stack
from stack import psql, call, SERVICE_KEY
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parents[2] / "src"
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
APP = ThreadingHTTPServer(("localhost", 0), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=APP.serve_forever, daemon=True).start()
APP_URL = f"http://localhost:{APP.server_address[1]}"

DIALOG_ACCEPT = "window.__APEX_TEST_DIALOG__ = (kind, o) => kind === 'confirm' ? true : kind === 'choose' ? ((o.options || []).find(x => x.primary) || (o.options || [])[0] || {}).value : undefined;"
RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

RUN = uuid.uuid4().hex[:5]
PW = "Passw0rd!long"
PDF = b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"

def config(url=None, key=None, drive=True):
    return ("window.APEX_CLOUD_CONFIG = " + json.dumps({
        "supabaseUrl": url or "", "supabaseAnonKey": key or "",
        "pyqDriveApiKey": "test-drive-key" if drive else "",
        "pyqDownloadUrl": "https://www.googleapis.com/drive/v3/files/{id}?alt=media&key={key}"}) + ";")

def device(b, configured=True):
    ctx = b.new_context(timezone_id="Asia/Kolkata", service_workers="block", accept_downloads=True)
    key = stack.PUBLISHABLE_KEY if os.environ.get("APEX_TEST_KEY") == "publishable" else stack.ANON_KEY
    body = config(stack.URL, key) if configured else config()
    ctx.route("**/cloud-config.js", lambda r: r.fulfill(status=200, body=body, headers={"content-type": "application/javascript"}))
    ctx.route("https://www.googleapis.com/**", lambda r: r.fulfill(status=200, body=PDF, headers={"content-type": "application/pdf"}))
    p = ctx.new_page(); p._errs = []
    p.on("pageerror", lambda e: p._errs.append(str(e).split("\n")[0]))
    p.on("dialog", lambda d: d.accept())
    # 5.7: APEX's own dialogs are answered the way the old browser dialogs were
    # (OK / the first, recommended choice). Dialogs get their own tests.
    p.add_init_script(DIALOG_ACCEPT)
    p._ctx = ctx
    return p

def boot(p, seed=None):
    if seed:
        p.goto(f"{APP_URL}/manifest.webmanifest"); p.evaluate(seed)
    p.goto(f"{APP_URL}/index.html")
    p.wait_for_function("() => typeof studyStorageMode !== 'undefined' && studyStorageMode !== 'pending'", timeout=10000)
    p.wait_for_timeout(600)

def wait_synced(p, timeout=15000):
    p.wait_for_function("() => { const s = ApexCloud.status(); return !s.busy && (s.state === 'synced' || s.state === 'error'); }", timeout=timeout)
    return p.evaluate("() => ApexCloud.status()")

def sync(p):
    r = p.evaluate("() => ApexCloud.syncNow('test')")
    p.wait_for_timeout(150)
    return r

def open_account(p):
    p.evaluate("() => apexOpenPage('settings')"); p.wait_for_timeout(200)

def server_count(user, collection, deleted=False):
    return int(psql(f"select count(*) from public.sync_records s join public.profiles p on p.user_id = s.user_id "
                    f"where p.username = '{user}' and collection = '{collection}' and deleted = {str(deleted).lower()}"))

s = stack.Stack().start()
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        UA, UB = f"alpha_{RUN}", f"bravo_{RUN}"

        # ==============================================================
        print("\n=== 1. NOT CONFIGURED: APEX IS UNCHANGED ===")
        p = device(b, configured=False)
        reqs = []; p.on("request", lambda r: reqs.append(r.url) if "localhost" not in r.url and "fonts.g" not in r.url else None)
        boot(p); open_account(p)
        check("Header says data is on this device", "ON THIS DEVICE" in p.text_content(".system-status").upper())
        check("Settings explains cloud is not set up", "not set up" in p.text_content("#settingsAccount"))
        check("No network requests to any cloud service", not reqs, str(reqs[:2]))
        check("No page errors", not p._errs, "; ".join(p._errs[:2]))
        p._ctx.close()

        # ==============================================================
        print("\n=== 2. SIGN-UP ON DEVICE A WITH EXISTING DATA ===")
        A = device(b)
        seedA = """() => {
          localStorage.setItem('apexFitnessRecords', JSON.stringify([{id:'fitness-a1', kind:'football', session:'Match', position:'Striker', date:'2026-12-01', minutes:90, rating:8, createdAt:'2026-12-01T10:00:00Z'}]));
          localStorage.setItem('apexFinanceTx', JSON.stringify([{id:'fx-a1', kind:'out', amount:50, category:'Travel', note:'bus', date:'2026-12-02', createdAt:'2026-12-02T10:00:00Z'}]));
          localStorage.setItem('apexSpecialDays', JSON.stringify([{id:'sd-a1', title:'Mock exam', date:'2027-01-10', category:'exam', repeat:'once', description:''},
                                                                  {id:'sd-a2', title:'Old event', date:'2027-02-10', category:'event', repeat:'once', description:''}]));
          localStorage.setItem('apexXPState', JSON.stringify({totalXP: 100, awarded: {'task:old-a': 1}, seeded: true}));
        }"""
        boot(A, seedA)
        A.evaluate("""() => saveStudyRecord({subject:'Physics', chapter:'Optics', minutes:60, date:'2026-12-03', type:'Paper Solving', notes:'', createdAt:'2026-12-03T10:00:00Z'})""")
        check("Header says not signed in", "NOT SIGNED IN" in A.text_content(".system-status").upper())
        open_account(A)
        A.click("#settingsAccount .acct-tabs button:has-text('Create account')")
        A.fill("#acctUser", UA); A.fill("#acctEmail", f"{UA}@apex.test"); A.fill("#acctNewPw", PW)
        A.click("#settingsAccount form button[type=submit]"); A.wait_for_timeout(1500)
        check("Account created and signed in", A.evaluate("() => ApexCloud.status().signedIn"))
        prof = A.evaluate("() => ApexCloud.profile()")
        check("Profile has the username and a 10-digit Player ID", prof and prof["username"] == UA and re.fullmatch(r"[1-9]\d{9}", prof["player_id"]), json.dumps(prof))
        check("Device with existing data asks before adding it to the account", A.evaluate("() => ApexCloud.linkState()") == "ask" and "Add this device" in A.text_content("#settingsAccount"))
        check("Nothing is uploaded before the player agrees", server_count(UA, "fitness") == 0)
        A.click("#settingsAccount button:has-text(\"Add this device's data\")"); wait_synced(A)
        check("After agreeing, the data reaches the account", server_count(UA, "fitness") == 1 and server_count(UA, "financeTx") == 1 and server_count(UA, "specialDays") == 2 and server_count(UA, "study") == 1,
              f"fitness {server_count(UA,'fitness')} finance {server_count(UA,'financeTx')} sd {server_count(UA,'specialDays')} study {server_count(UA,'study')}")
        check("Header shows synced", "SYNCED" in A.text_content(".system-status").upper())
        check("Player ID hidden until asked for", A.evaluate("() => document.querySelector('.acct-pid').textContent.includes('••••')"))
        A.wait_for_timeout(800)
        check("An automatic cloud backup was made after the first sync", int(psql(f"select count(*) from public.cloud_backups b join public.profiles p on p.user_id=b.user_id where p.username='{UA}'")) == 1)

        # ==============================================================
        print("\n=== 3. SIGN-IN WITH USERNAME ON DEVICE B (EMPTY) ===")
        B = device(b); boot(B); open_account(B)
        B.fill("#acctId", UA); B.fill("#acctPw", "wrong-password")
        B.click("#settingsAccount form button[type=submit]"); B.wait_for_timeout(700)
        check("Wrong password: clear message, not signed in", "Wrong username or password" in B.text_content("#acctMsg") and not B.evaluate("() => ApexCloud.status().signedIn"))
        B.fill("#acctId", UA.upper()); B.fill("#acctPw", PW)
        B.click("#settingsAccount form button[type=submit]")
        B.wait_for_timeout(500); wait_synced(B)
        st = B.evaluate("""() => ({ fit: fit.map(r => r.id), fin: JSON.parse(localStorage.getItem('apexFinanceTx')).map(r => r.id),
                                   sd: ApexSpecialDays.list().map(r => r.id).sort(), study: studyRecords.map(r => r.chapter + '|' + r.type) })""")
        check("Username sign-in (any capitals) on an empty device links automatically", B.evaluate("() => ApexCloud.linkState()") == "linked")
        check("Fitness arrives on device B, including in the module's memory", st["fit"] == ["fitness-a1"], str(st["fit"]))
        check("Finance and special days arrive", st["fin"] == ["fx-a1"] and st["sd"] == ["sd-a1", "sd-a2"])
        check("Study record arrives in IndexedDB with its type", st["study"] == ["Optics|Paper Solving"], str(st["study"]))
        B.evaluate("() => { apexOpenPage('study'); }"); B.wait_for_timeout(200)
        check("…and shows in Subject Comparison's Paper Solving bar", "1h 0m" in B.evaluate("() => [...document.querySelectorAll('#subjectChart .chart-row')].find(r => r.textContent.includes('Paper Solving')).textContent"))

        # ==============================================================
        print("\n=== 4. OFFLINE WORK AND RECONNECTING ===")
        B._ctx.set_offline(True)
        B.evaluate("() => window.dispatchEvent(new Event('offline'))")
        B.evaluate("""() => { const t = JSON.parse(localStorage.getItem('apexFinanceTx'));
                 t.push({id:'fx-b1', kind:'in', amount:500, category:'Pocket money', note:'', date:'2026-12-04', createdAt:new Date().toISOString()});
                 writeStorage('apexFinanceTx', t);
                 const d = ApexSpecialDays.list().filter(x => x.id !== 'sd-a2'); writeStorage('apexSpecialDays', d); }""")
        B.wait_for_timeout(1500)
        pend = B.evaluate("() => ApexCloud._internal.diff(ApexCloud._internal.snapshotLocal()).map(c => c.c + ':' + c.id + (c.del ? ':del' : ''))")
        check("Offline: APEX keeps working, says so, and holds the changes", "OFFLINE" in B.text_content(".system-status").upper() and "financeTx:fx-b1" in pend and "specialDays:sd-a2:del" in pend, str(pend))
        check("Offline changes are still only on device B", server_count(UA, "financeTx") == 1)
        A.evaluate("""() => { fit.push({id:'fitness-a2', kind:'strength', exercise:'Push-ups', date:'2026-12-05', sets:[20,20], totalReps:40, notes:'', createdAt:new Date().toISOString()}); saveFit(); }""")
        A.wait_for_timeout(300); sync(A); wait_synced(A)
        B._ctx.set_offline(False); B.evaluate("() => window.dispatchEvent(new Event('online'))")
        B.wait_for_timeout(1500); wait_synced(B)
        sync(A); wait_synced(A)
        a = A.evaluate("() => ({ fin: JSON.parse(localStorage.getItem('apexFinanceTx')).map(r => r.id).sort(), sd: ApexSpecialDays.list().map(r => r.id), fit: fit.map(r => r.id).sort() })")
        bb = B.evaluate("() => ({ fit: fit.map(r => r.id).sort() })")
        check("Back online: B's new entry reaches A", a["fin"] == ["fx-a1", "fx-b1"], str(a["fin"]))
        check("B's offline deletion reaches A (tombstone)", a["sd"] == ["sd-a1"], str(a["sd"]))
        check("A's change made meanwhile reaches B; nothing lost on either side", bb["fit"] == ["fitness-a1", "fitness-a2"], str(bb["fit"]))

        # ==============================================================
        print("\n=== 5. CONFLICTS: THE NEWER EDIT WINS, WHENEVER IT SYNCS ===")
        B._ctx.set_offline(True); B.evaluate("() => window.dispatchEvent(new Event('offline'))")
        B.evaluate("""() => { const t = JSON.parse(localStorage.getItem('apexFinanceTx')); t.find(x => x.id === 'fx-a1').note = 'edited on B first (offline)'; writeStorage('apexFinanceTx', t); }""")
        B.wait_for_timeout(1500)
        A.evaluate("""() => { const t = JSON.parse(localStorage.getItem('apexFinanceTx')); t.find(x => x.id === 'fx-a1').note = 'edited on A later'; writeStorage('apexFinanceTx', t); }""")
        A.wait_for_timeout(300); sync(A); wait_synced(A)
        B._ctx.set_offline(False); B.evaluate("() => window.dispatchEvent(new Event('online'))")
        B.wait_for_timeout(1500); wait_synced(B); sync(A); wait_synced(A)
        nA = A.evaluate("() => JSON.parse(localStorage.getItem('apexFinanceTx')).find(x => x.id === 'fx-a1').note")
        nB = B.evaluate("() => JSON.parse(localStorage.getItem('apexFinanceTx')).find(x => x.id === 'fx-a1').note")
        check("An older offline edit does not overwrite a newer one when it syncs later", nA == nB == "edited on A later", f"A: {nA} / B: {nB}")
        check("The device reports the conflict it settled", B.evaluate("() => ApexCloud.status().conflicts") >= 1)

        # ==============================================================
        print("\n=== 6. XP FROM TWO DEVICES ===")
        C = device(b)
        boot(C, """() => { localStorage.setItem('apexXPState', JSON.stringify({totalXP: 200, awarded: {'task:old-c': 1}, seeded: true}));
                           localStorage.setItem('apexTasks', JSON.stringify([{id:'task-c', text:'c', completed:false}])); }""")
        open_account(C); C.fill("#acctId", UA); C.fill("#acctPw", PW)
        C.click("#settingsAccount form button[type=submit]"); C.wait_for_timeout(1200)
        C.click("#settingsAccount button:has-text(\"Add this device's data\")"); wait_synced(C)
        for _ in range(2):                       # two rounds: each device sees the other's merge
            C.wait_for_timeout(700); sync(C); wait_synced(C); A.wait_for_timeout(700); sync(A); wait_synced(A)
        xa = A.evaluate("() => xpState.totalXP"); xc = C.evaluate("() => xpState.totalXP")
        check("XP earned separately on two devices adds up (100 + 200 = 300), not doubled", xa == 300 and xc == 300, f"A {xa} / C {xc}")
        A.evaluate("() => { xpState.totalXP += 25; xpSaveState(); }"); C.evaluate("() => { xpState.totalXP += 10; xpSaveState(); }")
        for _ in range(2):
            A.wait_for_timeout(700); sync(A); wait_synced(A); C.wait_for_timeout(700); sync(C); wait_synced(C)
        xa = A.evaluate("() => xpState.totalXP"); xc = C.evaluate("() => xpState.totalXP")
        check("XP earned on both at the same time is all kept (300 + 25 + 10)", xa == 335 and xc == 335, f"A {xa} / C {xc}")
        check("Award keys are merged so nothing can be awarded twice", A.evaluate("() => !!xpState.awarded['task:old-c'] && !!xpState.awarded['task:old-a']"))
        C._ctx.close()

        # ==============================================================
        print("\n=== 7. ONE DEVICE, ONE PLAYER ===")
        st, _ = call("POST", "/auth/v1/signup", {"email": f"{UB}@apex.test", "password": PW, "data": {"username": UB}})
        A.evaluate("() => { fit.push({id:'fitness-a3', kind:'strength', exercise:'Dips', date:'2026-12-06', sets:[10], totalReps:10, notes:'', createdAt:new Date().toISOString()}); saveFit(); }")
        open_account(A); A.click("#settingsAccount button:has-text('Sign out')"); A.wait_for_timeout(500)
        check("Signing out keeps this device's data", A.evaluate("() => fit.length") == 3)
        A.fill("#acctId", UB); A.fill("#acctPw", PW); A.click("#settingsAccount form button[type=submit]"); A.wait_for_timeout(1500)
        check("Another player signing in is told the data belongs to someone else", A.evaluate("() => ApexCloud.linkState()") == "other" and UA in A.text_content("#settingsAccount"))
        A.evaluate("() => ApexCloud.syncNow('test')"); A.wait_for_timeout(500)
        check("Nothing of the first player's reaches the second player's account", server_count(UB, "fitness") == 0 and server_count(UB, "financeTx") == 0)
        r = A.evaluate("() => ApexCloud.switchPlayer()")
        check("Switching is refused while the first player has unsynced changes", not r["ok"] and "never reached the cloud" in r["message"], r["message"][:90])
        check("…and the first player's data is untouched", A.evaluate("() => fit.length") == 3)
        A.click("#settingsAccount button:has-text('Sign out')"); A.wait_for_timeout(400)
        A.fill("#acctId", UA); A.fill("#acctPw", PW); A.click("#settingsAccount form button[type=submit]"); A.wait_for_timeout(1500); wait_synced(A)
        check("The first player signs back in and the waiting change syncs", server_count(UA, "fitness") == 3 and A.evaluate("() => ApexCloud.pendingCount()") == 0)
        A.click("#settingsAccount button:has-text('Sign out')"); A.wait_for_timeout(400)
        A.fill("#acctId", UB); A.fill("#acctPw", PW); A.click("#settingsAccount form button[type=submit]"); A.wait_for_timeout(1500)
        r = A.evaluate("() => ApexCloud.switchPlayer()"); A.wait_for_timeout(500)
        check("With nothing unsynced, switching player is allowed", r["ok"], r["message"])
        check("The device now holds only the second player's (empty) data", A.evaluate("() => fit.length === 0 && studyRecords.length === 0 && JSON.parse(localStorage.getItem('apexFinanceTx') || '[]').length === 0"))
        check("The first player's cloud data is intact", server_count(UA, "fitness") == 3 and server_count(UA, "financeTx") == 2)
        snaps = A.evaluate("() => ApexStore.listSnapshots().then(l => l.map(s => s.reason))")
        check("A local snapshot was taken before the switch", "before-player-switch" in snaps, str(snaps))

        # ==============================================================
        print("\n=== 8. CLOUD BACKUP AND RESTORE (device B, player A) ===")
        r = B.evaluate("() => ApexCloud.backupNow('manual')")
        check("Manual cloud backup", r["ok"], r["message"])
        r2 = B.evaluate("() => ApexCloud.backupNow('manual')")
        check("Backing up unchanged data again is not duplicated", r2.get("duplicate") is True, r2["message"])
        bid = B.evaluate("() => ApexCloud.listBackups().then(r => r.list[0].id)")
        B.evaluate("() => { fit = fit.filter(r => r.id !== 'fitness-a2'); saveFit(); }"); B.wait_for_timeout(300); sync(B); wait_synced(B)
        check("A record deleted and synced", B.evaluate("() => fit.some(r => r.id === 'fitness-a2')") is False and server_count(UA, "fitness", deleted=True) >= 1)
        with B.expect_navigation(timeout=20000):
            res = B.evaluate(f"() => ApexCloud.restoreBackup('{bid}', 'merge')")
        B.wait_for_function("() => typeof studyStorageMode !== 'undefined' && studyStorageMode !== 'pending'")
        B.wait_for_timeout(800)
        check("Restoring the cloud backup (merge) brings it back", B.evaluate("() => fit.some(r => r.id === 'fitness-a2')"), str(res)[:100])
        kinds = psql(f"select string_agg(b.kind, ',' order by b.created_at) from public.cloud_backups b join public.profiles p on p.user_id=b.user_id where p.username='{UA}'")
        check("A pre-restore copy was saved to the cloud first", "pre-restore" in kinds, kinds)
        sync(B); wait_synced(B)
        check("…and the restored record syncs back up", server_count(UA, "fitness") >= 3)

        # ==============================================================
        print("\n=== 9. SESSION EXPIRY, PASSWORD RESET, LOCKOUT ===")
        B.evaluate("() => { const s = JSON.parse(localStorage.getItem('apexCloudSession')); s.expires_at = Math.floor(Date.now()/1000) - 10; writeStorage('apexCloudSession', s); }")
        B.reload(); B.wait_for_timeout(1500)
        B.evaluate("() => ApexCloud.syncNow('test')")
        try: wait_synced(B)
        except Exception: print("    DEBUG status:", B.evaluate("() => JSON.stringify(ApexCloud.status())"), "| session:", B.evaluate("() => localStorage.getItem('apexCloudSession') ? 'present' : 'gone'"))
        check("An expired session is refreshed silently and sync continues", B.evaluate("() => ApexCloud.status().state") == "synced")
        D = device(b); boot(D); open_account(D)
        D.click("#settingsAccount .acct-tabs button:has-text('Forgot password')")
        stack.MAILBOX.clear(); D.fill("#acctResetEmail", f"{UA}@apex.test")
        D.click("#settingsAccount button:has-text('Email me a code')"); D.wait_for_timeout(1500)
        mail = next((m for m in stack.MAILBOX if f"{UA}@apex.test" in m["to"]), None)
        code = re.search(r"\b(\d{6})\b", mail["data"]).group(1) if mail else ""
        check("Forgot password: the code arrives by email", bool(code) and "on its way" in D.text_content("#acctMsg"))
        D.fill("#acctCode", code); D.fill("#acctResetPw", "Brand-new-Passw0rd")
        D.click("#settingsAccount form button[type=submit]"); D.wait_for_timeout(1500)
        check("Entering the code and a new password signs in", D.evaluate("() => ApexCloud.status().signedIn") and "Password changed" in D.text_content("#acctMsg"),
              D.text_content("#acctMsg") + " | " + D.evaluate("() => JSON.stringify(ApexCloud.status())")[:160])
        D._ctx.close()
        E = device(b); boot(E); open_account(E)
        for _ in range(9):
            E.fill("#acctId", UB); E.fill("#acctPw", "nope-nope"); E.click("#settingsAccount form button[type=submit]"); E.wait_for_timeout(250)
        check("Repeated wrong passwords: the username is locked with a clear message", "Too many wrong passwords" in E.text_content("#acctMsg"), E.text_content("#acctMsg"))
        E._ctx.close()

        # ==============================================================
        print("\n=== 10. PYQ LIBRARY ===")
        call("POST", "/rest/v1/pyq_papers", [
            {"exam": "JEE Main", "subject": "Physics", "year": 2024, "session": "January", "title": f"JEE Main 2024 Jan Shift 1 ({RUN})", "drive_file_id": f"PyqA{RUN}AAAAAAAA"},
            {"exam": "MHT CET", "subject": "Maths", "year": 2023, "session": "May", "title": f"MHT CET 2023 Maths ({RUN})", "drive_file_id": f"PyqB{RUN}AAAAAAAA"}],
            key=SERVICE_KEY, headers={"Authorization": "Bearer " + SERVICE_KEY, "Prefer": "return=minimal"})
        P = device(b); boot(P)
        P.evaluate("() => apexOpenPage('pyq')"); P.wait_for_timeout(1500)
        check("PYQ tile is enabled on Home", P.evaluate("() => !document.querySelector('[data-open-page=pyq]').disabled"))
        titles = P.evaluate("() => [...document.querySelectorAll('.pyq-row strong')].map(x => x.textContent)")
        check("The library lists papers without signing in", any(RUN in t for t in titles), str(titles[:3]))
        P.select_option(".pyq-filters select >> nth=0", "MHT CET"); P.wait_for_timeout(200)
        titles = P.evaluate("() => [...document.querySelectorAll('.pyq-row strong')].map(x => x.textContent)")
        check("Filtering by exam", titles and all("MHT CET" in t for t in titles), str(titles))
        P.click(".pyq-row:has-text('MHT CET 2023') button:has-text('Download')"); P.wait_for_timeout(1200)
        check("Download saves the paper on the device", P.evaluate("() => document.querySelector('.pyq-row.is-saved') !== null") and "Saved" in P.text_content("#pyqMsg"))
        check("The summary counts the downloaded paper", "1 on this device" in P.text_content("#pyqInfo"), P.text_content("#pyqInfo"))
        P._ctx.set_offline(True); P.evaluate("() => window.dispatchEvent(new Event('offline'))")
        P.evaluate("() => { apexOpenPage('home'); apexOpenPage('pyq'); }"); P.wait_for_timeout(1200)
        check("Offline: the library and the downloaded paper are still there", P.evaluate("() => !!document.querySelector('.pyq-row.is-saved')"))
        P.click(".pyq-row.is-saved button:has-text('Open')"); P.wait_for_timeout(600)
        check("Offline: the downloaded paper opens", P.evaluate("() => { const f = document.querySelector('.pyq-viewer iframe'); return !!f && f.src.startsWith('blob:'); }"))
        P.click(".pyq-viewer button:has-text('Close')")
        check("Offline: downloads of other papers are disabled, not broken", P.evaluate("() => [...document.querySelectorAll('.pyq-row:not(.is-saved) button')].every(b => b.disabled)"))
        P._ctx.set_offline(False)
        P.click(".pyq-row.is-saved button:has-text('Remove')"); P.wait_for_timeout(400)
        check("Remove a downloaded paper", P.evaluate("() => !document.querySelector('.pyq-row.is-saved')"))
        P._ctx.route("https://www.googleapis.com/**", lambda r: r.fulfill(status=200, body=b"<html>not a pdf</html>", headers={"content-type": "text/html"}))
        P.click(".pyq-row:has-text('MHT CET 2023') button:has-text('Download')"); P.wait_for_timeout(1000)
        check("A download that is not a PDF is refused", "not a PDF" in P.text_content("#pyqMsg") and not P.evaluate("() => !!document.querySelector('.pyq-row.is-saved')"))
        check("No page errors (PYQ)", not P._errs, "; ".join(P._errs[:2]))
        P._ctx.close()

        # ==============================================================
        print("\n=== 11. EVERYTHING ELSE ===")
        check("No page errors on device A", not A._errs, "; ".join(A._errs[:3]))
        check("No page errors on device B", not B._errs, "; ".join(B._errs[:3]))
        check("No secrets in shipped files (service_role, JWT secret)", not any(
            (SRC / f).read_text(errors="ignore").find(x) >= 0 for f in ["cloud.js", "cloud-config.js", "pyq.js", "index.html"] for x in [SERVICE_KEY, stack.SECRET]))
        conf = json.loads((SRC.parent / "src-tauri" / "tauri.conf.json").read_text())
        csp = json.dumps(conf)
        check("Windows app allows connections to Supabase and the Drive API", "https://*.supabase.co" in csp and "https://www.googleapis.com" in csp)
        check("Session tokens are never part of a backup", B.evaluate("() => !APEX_BACKUP_KEYS.includes('apexCloudSession') && !Object.keys(apexBuildBackup().localStorage).some(k => k.startsWith('apexCloud') || k === 'apexSyncState')"))
        b.close()
finally:
    s.stop(); APP.shutdown()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
