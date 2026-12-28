"""APEX 5.7 Parts 2–5 against the real local stack: targets, monthly targets,
test goals, clock and wallpaper settings sync between two devices; the PYQ
folder setting and corrections are admin-only and reach other players.
    python3 tests/cloud/test_57_cloud.py      (APEX_TEST_KEY=publishable also works)"""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
__file__ = str(pathlib.Path(__file__).parent / "test_app_sync.py")
exec(open(__file__).read().split("s = stack.Stack().start()")[0])      # shared helpers

DRIVE = {"ROOTFOLDER0001": [{"id": "PAPERMAIN24P01", "name": "Paper 1.pdf", "mimeType": "application/pdf", "size": "100", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "x"}]}
def drive(route):
    import urllib.parse, re as _re
    q = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)
    m = _re.match(r"'([^']+)' in parents", (q.get("q") or [""])[0])
    if m: return route.fulfill(status=200, body=json.dumps({"files": DRIVE.get(m.group(1), [])}), headers={"content-type": "application/json"})
    return route.fulfill(status=200, body=PDF, headers={"content-type": "application/pdf"})

s = stack.Stack().start()
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        U, V = f"c57a_{RUN}", f"c57b_{RUN}"

        print("\n=== 1. NEW DATA SYNCS BETWEEN DEVICES ===")
        A = device(b); boot(A)
        A.evaluate(f"() => ApexCloud.signUp({{username: '{U}', email: '{U}@apex.test', password: '{PW}'}})"); A.wait_for_timeout(400)
        open_account(A); wait_synced(A)
        A.evaluate("""() => {
          const now = new Date().toISOString(), k = ApexData.today();
          ApexStore.write('apexDailyTargets', [{ id: 'tg-1', title: 'Three hours', kind: 'study_minutes', amount: 180, subject: '', repeat: 'daily', date: '', remindAt: '20:00', createdAt: now, updatedAt: now }]);
          ApexStore.write('apexTargetLog', [{ id: 'tg-1|' + k, targetId: 'tg-1', date: k, title: 'Three hours', at: now }]);
          ApexStore.write('apexMonthlyTargets', [{ id: k.slice(0, 7), totalHours: 40, sessions: 20, chapters: 4, subjects: { Physics: { hours: 12, chapters: 2 } }, createdAt: now, updatedAt: now }]);
          ApexStore.write('apexTestGoals', { overall: 85, minimum: 60, subjects: { Physics: { target: 90 } }, byType: { Prelim: { overall: 75, minimum: 55, subjects: {} } }, updatedAt: now });
          ApexStore.write('apexClock', { format: '24', colour: '#9fd3ff', ambience: 'calm', updatedAt: now });
          ApexStore.write('apexWallpaper', { kind: 'preset', preset: 'dusk', dim: 40, blur: 2, updatedAt: now });
        }""")
        sync(A); wait_synced(A); sync(A); wait_synced(A)
        check("The server accepted every new collection (nothing refused)", A.evaluate("() => ApexCloud.status().rejected") == 0)
        for c in ["targets", "targetLog", "monthTargets"]:
            check(f"Server holds {c}", server_count(U, c) == 1)
        B = device(b); boot(B)
        B.evaluate(f"() => ApexCloud.signIn('{U}', '{PW}')"); B.wait_for_timeout(400); open_account(B); wait_synced(B); B.wait_for_timeout(800)
        got = B.evaluate("() => ({ t: ApexStore.read('apexDailyTargets', []), l: ApexStore.read('apexTargetLog', []), m: ApexStore.read('apexMonthlyTargets', []), g: ApexStore.read('apexTestGoals', null), c: ApexStore.read('apexClock', null), w: ApexStore.read('apexWallpaper', null) })")
        check("Daily targets and their check-offs arrive on the second device", got["t"] and got["t"][0]["title"] == "Three hours" and len(got["l"]) == 1)
        check("Monthly targets arrive", got["m"] and got["m"][0]["totalHours"] == 40)
        check("Test goals arrive (including exam-type goals)", got["g"] and got["g"]["byType"]["Prelim"]["overall"] == 75)
        check("Clock and wallpaper settings arrive", got["c"]["format"] == "24" and got["w"]["preset"] == "dusk")
        check("…and are applied there (Home redrawn after the sync)", B.evaluate("() => document.getElementById('apexClock').dataset.format === '24' && document.documentElement.classList.contains('has-wallpaper')"))
        check("Home on the second device shows the target ticked today", "1 of 1 done today" in B.inner_text("#homeTargets"))
        B.evaluate("() => { ApexStore.write('apexDailyTargets', []); }"); sync(B); wait_synced(B); sync(A); wait_synced(A); A.wait_for_timeout(500)
        check("Removing a target on one device removes it on the other", A.evaluate("() => ApexStore.read('apexDailyTargets', []).length") == 0)
        check("…and the server keeps it as a deletion, not lost history", server_count(U, "targets", deleted=True) == 1)
        A.evaluate("() => ApexStore.write('apexSpecialDays', [{ id: 'sd-x', title: 'Boards', date: '2027-03-01', category: 'exam', repeat: 'once', description: '', pinned: true, pinColor: '#ef3340', pinnedAt: new Date().toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }])")
        sync(A); wait_synced(A); sync(B); wait_synced(B); B.wait_for_timeout(500)
        check("A pinned special day (and its colour) syncs with the day itself", B.evaluate("() => ApexSpecialDays.pinned().map(x => x.pinColor).join()") == "#ef3340" and B.locator("#homePinned .pin-card").count() == 1)

        print("\n=== 2. PYQ FOLDER AND CORRECTIONS: ADMIN ONLY ===")
        C = device(b); C._ctx.route("https://www.googleapis.com/drive/v3/files?**", drive); boot(C)
        C.evaluate(f"() => ApexCloud.signUp({{username: '{V}', email: '{V}@apex.test', password: '{PW}'}})"); C.wait_for_timeout(400)
        r = C.evaluate("() => ApexPyqDrive.setFolder('https://drive.google.com/drive/folders/ROOTFOLDER0001')")
        check("A player who is not admin cannot set the PYQ folder", not r["ok"] and "admin" in r["message"])
        st, _ = call("POST", "/rest/v1/apex_settings", {"key": "pyq_folder_id", "value": "ROOTFOLDER0001"}, token=A.evaluate("() => JSON.parse(localStorage.getItem('apexCloudSession')).access_token"))
        check("…nor write the settings table directly", st >= 400)
        psql(f"insert into public.apex_admins (user_id) select user_id from public.profiles where username = '{U}' on conflict do nothing")
        A._ctx.route("https://www.googleapis.com/drive/v3/files?**", drive)
        A.evaluate("() => ApexPyqDrive.loadShared()"); A.wait_for_timeout(200)
        check("The admin is recognised", A.evaluate("() => ApexPyqDrive.status().admin"))
        r = A.evaluate("() => ApexPyqDrive.setFolder('not a link')")
        check("A link that is not a Drive folder is refused", not r["ok"])
        r = A.evaluate("() => ApexPyqDrive.setFolder('https://drive.google.com/drive/folders/ROOTFOLDER0001?usp=sharing')")
        check("The admin saves the folder for everyone", r["ok"] and psql("select value from public.apex_settings where key = 'pyq_folder_id'") == "ROOTFOLDER0001")
        r = C.evaluate("() => ApexPyqDrive.sync()")
        check("Another player's APEX picks up the folder from the server and indexes it", r["ok"] and r["total"] == 1 and C.evaluate("() => ApexPyqDrive.status().folderSource") == "server", json.dumps(r))
        r = C.evaluate("() => ApexPyqDrive.setOverride('PAPERMAIN24P01', { exam: 'JEE Main', year: 2024, subject: 'Physics' })")
        check("A player cannot correct a paper", not r["ok"])
        r = A.evaluate("() => ApexPyqDrive.setOverride('PAPERMAIN24P01', { exam: 'JEE Main', year: 2024, subject: 'Physics', topic: '', title: 'JEE Main 2024, 27 Jan Shift 2', hidden: false })")
        check("The admin corrects a paper", r["ok"])
        C.evaluate("() => ApexPyqDrive.loadShared()"); C.wait_for_timeout(200)
        p = C.evaluate("() => ApexPyqDrive.papers()[0]")
        check("The correction reaches the other player", p["year"] == 2024 and p["subject"] == "Physics" and p["title"] == "JEE Main 2024, 27 Jan Shift 2" and p["uncertain"] == [], json.dumps(p)[:200])
        A.evaluate("() => ApexPyqDrive.setOverride('PAPERMAIN24P01', { hidden: true })"); C.evaluate("() => ApexPyqDrive.loadShared()"); C.wait_for_timeout(200)
        check("The admin can hide a paper from players", C.evaluate("() => ApexPYQ.catalog().papers.length") == 0)
        st, rows = call("GET", "/rest/v1/apex_admins?select=*", token=A.evaluate("() => JSON.parse(localStorage.getItem('apexCloudSession')).access_token"))
        check("The admin list itself is not readable by players", st >= 400 or rows == [])
        for p_ in (A, B, C): check("No page errors", not p_._errs, "; ".join(p_._errs[:2]))
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
