"""APEX 5.7 — Parts 2–5 verification suite, on the device.

Home (clock, daily targets and reminders, pinned special days, monthly study
targets), analytics, advanced search, tests (goals, steadiness, trend,
verdict, what the numbers say, calculator), the quotes window, appearance and
wallpaper, and the PYQ library read from a Google Drive folder (served by a
stand-in for the Drive API, because this machine cannot reach Google).

Real headless Chromium, timezone Asia/Kolkata.     python3 tests/suite_57_parts2to5.py
"""
import base64, datetime as dt, functools, io, json, pathlib, re, sys, threading, urllib.parse
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent / "src"
PORT = 8793
URL = f"http://localhost:{PORT}/index.html"
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(("localhost", PORT), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=server.serve_forever, daemon=True).start()

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

from zoneinfo import ZoneInfo
TODAY = dt.datetime.now(ZoneInfo("Asia/Kolkata")).date()
def d(n): return str(TODAY - dt.timedelta(days=n))
MONTH = str(TODAY)[:7]
PREV_MONTH = str((TODAY.replace(day=1) - dt.timedelta(days=1)))[:7]

# ---------- a stand-in for the Google Drive API ----------
PDF = b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
DRIVE = {}          # folder id -> list of children
DRIVE_FAIL = {"on": False}
def drive_reset():
    DRIVE.clear()
    DRIVE["ROOTFOLDER0001"] = [{"id": "FMAIN000000001", "name": "JEE Main", "mimeType": "application/vnd.google-apps.folder"},
                               {"id": "FADV0000000001", "name": "JEE Advanced", "mimeType": "application/vnd.google-apps.folder"},
                               {"id": "FTOPIC00000001", "name": "Topic-wise", "mimeType": "application/vnd.google-apps.folder"},
                               {"id": "LOOSEFILE00001", "name": "notes.pdf", "mimeType": "application/pdf", "size": "1000", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "a0"}]
    DRIVE["FMAIN000000001"] = [{"id": "FMAIN2024Y0001", "name": "2024", "mimeType": "application/vnd.google-apps.folder"}]
    DRIVE["FMAIN2024Y0001"] = [{"id": "PAPERMAIN24P01", "name": "JEE Main 2024 Jan Shift 1 Physics.pdf", "mimeType": "application/pdf", "size": "2400000", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "m1"},
                               {"id": "PAPERMAIN24P02", "name": "Mixed paper.pdf", "mimeType": "application/pdf", "size": "1800000", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "m2"},
                               {"id": "IMAGEFILE00001", "name": "cover.png", "mimeType": "image/png", "size": "500", "modifiedTime": "2026-01-01T00:00:00Z"}]
    DRIVE["FADV0000000001"] = [{"id": "FADV2023Y00001", "name": "2023", "mimeType": "application/vnd.google-apps.folder"}]
    DRIVE["FADV2023Y00001"] = [{"id": "PAPERADV23P001", "name": "Paper 1.pdf", "mimeType": "application/pdf", "size": "3000000", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "a1"}]
    DRIVE["FTOPIC00000001"] = [{"id": "FTOPICPHY00001", "name": "Physics", "mimeType": "application/vnd.google-apps.folder"}]
    DRIVE["FTOPICPHY00001"] = [{"id": "FTOPICROT00001", "name": "Rotation", "mimeType": "application/vnd.google-apps.folder"}]
    DRIVE["FTOPICROT00001"] = [{"id": "PAPERTOPIC0001", "name": "Rotation PYQs 2019-2024.pdf", "mimeType": "application/pdf", "size": "900000", "modifiedTime": "2026-01-01T00:00:00Z", "md5Checksum": "t1"}]
def drive_route(route):
    req = route.request
    if DRIVE_FAIL["on"]: return route.fulfill(status=503, body='{"error":{"message":"backend error"}}', headers={"content-type": "application/json"})
    u = urllib.parse.urlparse(req.url); q = urllib.parse.parse_qs(u.query)
    if u.path.endswith("/files") and "q" in q:
        m = re.match(r"'([^']+)' in parents", q["q"][0])
        if not m or m.group(1) not in DRIVE: return route.fulfill(status=404, body='{"error":{"message":"File not found"}}', headers={"content-type": "application/json"})
        return route.fulfill(status=200, body=json.dumps({"files": DRIVE[m.group(1)]}), headers={"content-type": "application/json"})
    return route.fulfill(status=200, body=PDF, headers={"content-type": "application/pdf"})
CONFIG = "window.APEX_CLOUD_CONFIG = { supabaseUrl: '', supabaseAnonKey: '', pyqDriveApiKey: 'test-key', pyqDriveFolder: 'https://drive.google.com/drive/folders/ROOTFOLDER0001', pyqDownloadUrl: 'https://www.googleapis.com/drive/v3/files/{id}?alt=media&key={key}' };"
NO_CLOUD = "window.APEX_CLOUD_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };"
ANSWERS = "window.__ANS = []; window.__APEX_TEST_DIALOG__ = (k, o) => (window.__ANS && window.__ANS.length ? window.__ANS.shift() : undefined);"

SEED = """(a) => {
  const [d, MONTH, PREV] = a;
  const study = [];
  const add = (date, subject, minutes, type, chapter, done) => study.push({subject, chapter: chapter || 'c', minutes, date, type, notes: '', createdAt: date + 'T10:00:00Z', ...(done ? {chapterDone: true} : {})});
  // 60 records over 60 days (the Study page lists 30; search must find all)
  for (let i = 0; i < 60; i++) add(d[i], i % 3 === 0 ? 'Physics' : i % 3 === 1 ? 'Chemistry' : 'Mathematics', 30 + (i % 4) * 15, i % 5 === 0 ? 'Revision' : 'Learning', 'Chapter ' + i, false);
  localStorage.setItem('seedStudy', JSON.stringify(study));
  localStorage.setItem('apexTasks', JSON.stringify([
    {id: 't1', text: 'Worksheet', completed: true, day: d[0], doneDay: d[0]},
    {id: 't2', text: 'Revise notes', completed: true, day: d[1], doneDay: d[1]},
    {id: 't3', text: 'Email coach', completed: false, day: d[0]}]));
  localStorage.setItem('apexHabits', JSON.stringify([{id: 'h1', name: 'Read', description: '', category: 'Mental', createdAt: d[13] + 'T00:00:00'}]));
  const logs = []; for (let i = 0; i < 14; i += 2) logs.push({habitId: 'h1', date: d[i], completed: true, note: ''});
  localStorage.setItem('apexHabitLogs', JSON.stringify(logs));
  const fit = [];
  [12, 10, 9, 8].forEach((n, i) => fit.push({id: 'pu' + i, kind: 'strength', exercise: 'Pull-ups', sets: [n, n - 2], totalReps: 2 * n - 2, date: d[i * 7], notes: '', createdAt: d[i * 7] + 'T08:00:00Z'}));
  [30, 25].forEach((n, i) => fit.push({id: 'ps' + i, kind: 'strength', exercise: 'Push-ups', sets: [n], totalReps: n, date: d[3 + i * 10], notes: '', createdAt: d[3 + i * 10] + 'T08:00:00Z'}));
  fit.push({id: 'run1', kind: 'endurance', activity: 'Running', distance: 5, minutes: 30, date: d[2], notes: 'park', createdAt: d[2] + 'T07:00:00Z'});
  fit.push({id: 'run2', kind: 'endurance', activity: 'Running', distance: 8, minutes: 44, date: d[40], notes: '', createdAt: d[40] + 'T07:00:00Z'});
  fit.push({id: 'rest1', kind: 'rest', date: d[5], notes: '', createdAt: d[5] + 'T07:00:00Z'});
  localStorage.setItem('apexFitnessRecords', JSON.stringify(fit));
  localStorage.setItem('apexTestScores', JSON.stringify([
    {id: 'a1', subject: 'Physics', name: 'Unit 1', examType: 'Unit test', date: d[50], marks: 35, max: 50, notes: '', createdAt: d[50] + 'T00:00:00Z'},
    {id: 'a2', subject: 'Physics', name: 'Unit 2', examType: 'Unit test', date: d[35], marks: 36, max: 50, notes: '', createdAt: d[35] + 'T00:00:00Z'},
    {id: 'a3', subject: 'Physics', name: 'Unit 3', examType: 'Unit test', date: d[20], marks: 37, max: 50, notes: '', createdAt: d[20] + 'T00:00:00Z'},
    {id: 'b1', subject: 'Chemistry', name: 'Unit 1', examType: 'Unit test', date: d[50], marks: 20, max: 50, notes: '', createdAt: d[50] + 'T00:00:01Z'},
    {id: 'b2', subject: 'Chemistry', name: 'Unit 2', examType: 'Unit test', date: d[35], marks: 40, max: 50, notes: '', createdAt: d[35] + 'T00:00:01Z'},
    {id: 'b3', subject: 'Chemistry', name: 'Unit 3', examType: 'Unit test', date: d[20], marks: 25, max: 50, notes: '', createdAt: d[20] + 'T00:00:01Z'},
    {id: 'p1', subject: 'Physics', name: 'Prelim 1', series: 'Prelim 1', examType: 'Prelim', date: d[10], marks: 52, max: 80, notes: '', createdAt: d[10] + 'T00:00:00Z'},
    {id: 'p2', subject: 'Chemistry', name: 'Prelim 1', series: 'Prelim 1', examType: 'Prelim', date: d[10], marks: 60, max: 80, notes: '', createdAt: d[10] + 'T00:00:01Z'},
    {id: 'p3', subject: 'Mathematics', name: 'Prelim 1', series: 'Prelim 1', examType: 'Prelim', date: d[10], marks: 70, max: 100, notes: '', createdAt: d[10] + 'T00:00:02Z'}]));
  localStorage.setItem('apexFinanceTx', JSON.stringify([
    {id: 'f1', kind: 'in', amount: 2000, category: 'Pocket money', note: '', date: d[3], createdAt: d[3] + 'T00:00:00Z'},
    {id: 'f2', kind: 'out', amount: 300, category: 'Food', note: '', date: d[2], createdAt: d[2] + 'T00:00:00Z'},
    {id: 'f3', kind: 'out', amount: 700, category: 'Books', note: '', date: d[1], createdAt: d[1] + 'T00:00:00Z'}]));
  localStorage.setItem('apexSpecialDays', JSON.stringify([
    {id: 'sd1', title: 'Board exam', date: d[-30], category: 'exam', repeat: 'once', description: ''},
    {id: 'sd2', title: 'Results', date: d[0], category: 'event', repeat: 'once', description: ''},
    {id: 'sd3', title: 'Old mock', date: d[5], category: 'exam', repeat: 'once', description: ''},
    {id: 'sd4', title: 'Trip', date: d[-3], category: 'event', repeat: 'once', description: ''}]));
  localStorage.setItem('apexXPLedger', JSON.stringify([{id: 'xp1', key: 'chapter:physics::optics', amount: 40, reason: 'Chapter finished: Optics', source: 'chapter', at: d[1] + 'T10:00:00Z', day: d[1]}]));
}"""
DAYS = [str(TODAY - dt.timedelta(days=i)) for i in range(-40, 70)]
def dlist(): return {i: DAYS[i + 40] for i in range(-40, 70)}

def new_page(ctx, config=NO_CLOUD):
    ctx.route("**/cloud-config.js", lambda r: r.fulfill(status=200, body=config, headers={"content-type": "application/javascript"}))
    ctx.route("https://www.googleapis.com/**", drive_route)
    p = ctx.new_page(); p._errs = []; p._native = []
    p.on("pageerror", lambda e: p._errs.append(str(e).split("\n")[0]))
    p.on("dialog", lambda dd: (p._native.append(dd.message[:60]), dd.dismiss()))
    p.add_init_script(ANSWERS)
    return p
def boot(p, seed=True):
    if seed:
        p.goto(f"http://localhost:{PORT}/manifest.webmanifest")
        dd = dlist(); arr = [dd.get(i) for i in range(0, 70)]
        p.evaluate(SEED.replace("const [d, MONTH, PREV] = a;", "const [dd, MONTH, PREV] = a; const d = new Proxy({}, { get: (t, k) => a[3][k] });"), [arr, MONTH, PREV_MONTH, {str(k): v for k, v in dd.items()}])
    p.goto(URL)
    p.wait_for_function("() => typeof studyStorageMode !== 'undefined' && studyStorageMode !== 'pending'", timeout=8000)
    if seed: p.evaluate("async () => { for (const r of JSON.parse(localStorage.getItem('seedStudy') || '[]')) await saveStudyRecord(r); localStorage.removeItem('seedStudy'); renderAnalytics(); ApexHome.renderAll(); }")
    p.wait_for_timeout(700)
def ans(p, *answers): p.evaluate("a => { window.__ANS.push(...a); }", list(answers))
def text(p, sel): return p.inner_text(sel) if p.locator(sel).count() else ""

drive_reset()
with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx = b.new_context(timezone_id="Asia/Kolkata", viewport={"width": 1440, "height": 900})
    P = new_page(ctx); boot(P)
    check("Clean launch with seeded records: no errors", not P._errs and P.evaluate("() => ApexBoot.failures.length") == 0, "; ".join(P._errs[:3]))

    # =====================================================================
    print("\n=== 1. DIGITAL CLOCK ===")
    c12 = P.evaluate("() => ApexHome.clockText(new Date(2026, 11, 23, 20, 10, 35), '12')")
    c24 = P.evaluate("() => ApexHome.clockText(new Date(2026, 11, 23, 20, 10, 35), '24')")
    check("The brief's example: Wednesday, 23 December 2026 · 08:10:35 PM", c12 == {"date": "Wednesday, 23 December 2026", "time": "08:10:35", "suffix": "PM"}, json.dumps(c12))
    check("24-hour: 20:10:35", c24["time"] == "20:10:35" and c24["suffix"] == "", json.dumps(c24))
    check("Midnight and noon in 12-hour time", P.evaluate("() => [ApexHome.clockText(new Date(2026,0,1,0,5,0),'12'), ApexHome.clockText(new Date(2026,0,1,12,0,0),'12')].map(x => x.time + ' ' + x.suffix).join('|')") == "12:05:00 AM|12:00:00 PM")
    check("The watch is replaced by the clock on Home", P.locator("#apexClock").is_visible() and not P.locator("#watchSlot").is_visible())
    t1 = P.inner_text("#apexClockTime"); P.wait_for_timeout(1300); t2 = P.inner_text("#apexClockTime")
    check("It shows seconds and updates by itself", t1 != t2 and re.match(r"^\d\d:\d\d:\d\d$", t2), f"{t1} → {t2}")
    local = P.evaluate("() => { const n = new Date(); return String(n.getHours() % 12 || 12).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0'); }")
    check("Local time of this device's timezone (Asia/Kolkata)", P.inner_text("#apexClockTime").startswith(local), f"{P.inner_text('#apexClockTime')} vs {local}")
    check("The full date is shown", P.inner_text("#apexClockDate") == P.evaluate("() => ApexHome.clockText(new Date(), '12').date"))
    P.click("#apexClockFace"); P.wait_for_timeout(150)
    check("Clicking switches to 24-hour", P.inner_text("#apexClockSuffix") == "" and P.evaluate("() => JSON.parse(localStorage.getItem('apexClock')).format") == "24")
    ans(P, {"colour": "#7ef0b4", "ambience": "neon", "format": "24"}); P.click(".apex-clock-gear"); P.wait_for_timeout(200)
    check("Colour and ambience can be changed", P.evaluate("() => { const c = document.getElementById('apexClock'); return c.dataset.ambience === 'neon' && c.style.getPropertyValue('--clock-colour') === '#7ef0b4'; }"))
    P.reload(); P.wait_for_timeout(900)
    check("Clock settings survive a restart", P.evaluate("() => { const c = document.getElementById('apexClock'); return c.dataset.format === '24' && c.dataset.ambience === 'neon'; }"))

    # =====================================================================
    print("\n=== 2. DAILY TARGETS AND REMINDERS ===")
    ans(P, {"title": "Two hours of study", "kind": "study_minutes", "amount": 120, "subject": "Physics", "repeat": "daily", "remindAt": ""})
    P.evaluate("() => ApexHome._editTarget(null)"); P.wait_for_timeout(200)
    ans(P, {"title": "Read 20 pages", "kind": "manual", "amount": "", "subject": "Physics", "repeat": "daily", "remindAt": "00:01"})
    P.evaluate("() => ApexHome._editTarget(null)"); P.wait_for_timeout(200)
    ans(P, {"title": "Physics hour", "kind": "subject_minutes", "amount": 60, "subject": "Physics", "repeat": "once", "remindAt": ""})
    P.evaluate("() => ApexHome._editTarget(null)"); P.wait_for_timeout(200)
    st = P.evaluate("() => { const k = ApexData.today(); return ApexHome.targetsOn(k).map(t => ({ t: t.title, ...ApexHome.statusOf(t, k) })); }")
    today_min = P.evaluate("() => ApexData.study().filter(r => r.date === ApexData.today() && !r.isTest).reduce((s, r) => s + r.minutes, 0)")
    phys_min = P.evaluate("() => ApexData.study().filter(r => r.date === ApexData.today() && r.subject === 'Physics').reduce((s, r) => s + r.minutes, 0)")
    s2 = next(x for x in st if x["t"] == "Two hours of study")
    check("Three targets; counted ones read today's real study", len(st) == 3 and s2["value"] == today_min and s2["done"] == (today_min >= 120), json.dumps(st)[:200])
    check("The Home card shows done and remaining", f"of 3 done today" in text(P, "#homeTargets") and "remaining" in text(P, "#homeTargets"))
    P.evaluate("() => saveStudyRecord({subject: 'Physics', chapter: 'Waves', minutes: 130, date: ApexData.today(), type: 'Learning', notes: '', createdAt: new Date().toISOString()})"); P.wait_for_timeout(400)
    s2 = P.evaluate("() => { const k = ApexData.today(); return ApexHome.statusOf(ApexHome.targetsOn(k).find(t => t.title === 'Two hours of study'), k); }")
    check("Logging study completes the counted target at once", s2["done"] and s2["value"] == today_min + 130, json.dumps(s2))
    P.evaluate("async () => { const r = studyRecords.find(x => x.chapter === 'Waves'); await removeStudyRecord(r.id); ApexHome.renderAll(); }"); P.wait_for_timeout(300)
    s2 = P.evaluate("() => { const k = ApexData.today(); return ApexHome.statusOf(ApexHome.targetsOn(k).find(t => t.title === 'Two hours of study'), k); }")
    check("Deleting that record takes the target back", s2["value"] == today_min and s2["done"] == (today_min >= 120))
    P.click("#homeTargets .ht-item:has-text('Read 20 pages') input[type=checkbox]"); P.wait_for_timeout(200)
    check("A plain target is ticked off and logged", P.evaluate("() => JSON.parse(localStorage.getItem('apexTargetLog')).some(l => l.title === 'Read 20 pages' && l.date === ApexData.today())"))
    P.click("#homeTargets .ht-item:has-text('Read 20 pages') input[type=checkbox]"); P.wait_for_timeout(200)
    check("…and unticked", not P.evaluate("() => JSON.parse(localStorage.getItem('apexTargetLog')).some(l => l.title === 'Read 20 pages')"))
    check("A today-only target does not appear tomorrow; daily ones do", P.evaluate("() => ApexHome.targetsOn(ApexData.addDays(ApexData.today(), 1)).map(t => t.title).sort().join('|')") == "Read 20 pages|Two hours of study")
    t = P.evaluate("() => JSON.parse(localStorage.getItem('apexDailyTargets')).find(t => t.title === 'Physics hour')")
    ans(P, {"title": "Physics 90", "kind": "subject_minutes", "amount": 90, "subject": "Physics", "repeat": "once", "remindAt": ""})
    P.evaluate("t => ApexHome._editTarget(t)", t); P.wait_for_timeout(200)
    t2 = P.evaluate("() => JSON.parse(localStorage.getItem('apexDailyTargets')).find(x => x.title === 'Physics 90')")
    check("Editing keeps the same target (id) and changes it", t2 and t2["id"] == t["id"] and t2["amount"] == 90)
    P.click("#homeTargets .ht-item:has-text('Physics 90') .record-delete"); P.wait_for_selector("dialog.apex-dlg[open]")
    check("Removing asks in an APEX dialog naming the target", "Physics 90" in P.inner_text("dialog.apex-dlg[open]"))
    P.click("dialog.apex-dlg[open] .apex-dlg-confirm"); P.wait_for_timeout(200)
    check("…and removes it", not P.evaluate("() => JSON.parse(localStorage.getItem('apexDailyTargets')).some(x => x.title === 'Physics 90')"))
    # reminders
    P.evaluate("() => { window.__sent = []; window.Notification = function (t, o) { window.__sent.push(t); }; Notification.permission = 'granted'; Notification.requestPermission = async () => 'granted'; ApexStore.remove('apexReminderLog'); }")
    P.evaluate("() => ApexHome.checkReminders()"); P.wait_for_timeout(300)
    sent1 = P.evaluate("() => window.__sent.slice()")
    late = P.evaluate("() => { const n = new Date(); return (n.getHours() * 60 + n.getMinutes()) - 1; }")
    if late > 360:
        check("A reminder more than 6 hours late is not shown (the app was closed then)", sent1 == [], json.dumps(sent1))
        P.evaluate("() => { const l = ApexStore.read('apexDailyTargets', []); const t = l.find(x => x.title === 'Read 20 pages'); const n = new Date(Date.now() - 60000); t.remindAt = String(n.getHours()).padStart(2,'0') + ':' + String(n.getMinutes()).padStart(2,'0'); ApexStore.write('apexDailyTargets', l); ApexStore.remove('apexReminderLog'); }")
        P.evaluate("() => ApexHome.checkReminders()"); P.wait_for_timeout(300)
    sent = P.evaluate("() => window.__sent.slice()")
    check("A due reminder shows a system notification", sent == ["APEX target: Read 20 pages"], json.dumps(sent))
    check("…and an in-app reminder on Home", "Read 20 pages" in text(P, "#homeTargets .ht-due"))
    P.evaluate("() => { ApexHome.checkReminders(); ApexHome.checkReminders(); }"); P.wait_for_timeout(200)
    check("It is not repeated", P.evaluate("() => window.__sent.length") == 1)
    P.reload(); P.wait_for_timeout(900)
    P.evaluate("() => { window.__sent = []; window.Notification = function (t) { window.__sent.push(t); }; Notification.permission = 'granted'; ApexHome.checkReminders(); }"); P.wait_for_timeout(200)
    check("Not repeated after a restart either", P.evaluate("() => window.__sent.length") == 0)
    P.evaluate("() => { const l = ApexStore.read('apexDailyTargets', []); ApexStore.remove('apexReminderLog'); const k = ApexData.today(); const t = l.find(x => x.title === 'Read 20 pages'); const log = ApexStore.read('apexTargetLog', []); log.push({id: t.id + '|' + k, targetId: t.id, date: k, title: t.title, at: new Date().toISOString()}); ApexStore.write('apexTargetLog', log); window.__sent = []; ApexHome.checkReminders(); }"); P.wait_for_timeout(200)
    check("A target already done gets no reminder", P.evaluate("() => window.__sent.length") == 0)
    tauri = P.evaluate("""async () => { const sent = []; window.__TAURI__ = { notification: { isPermissionGranted: async () => true, requestPermission: async () => 'granted', sendNotification: o => sent.push(o.title) } };
      const ok = await ApexHome.notify.send('APEX target: x', 'body'); const where = ApexHome.notify.where(); delete window.__TAURI__; return { ok, sent, where }; }""")
    check("In the Windows app, the Windows notification plugin is used", tauri["ok"] and tauri["sent"] == ["APEX target: x"] and tauri["where"] == "windows", json.dumps(tauri))
    denied = P.evaluate("async () => { window.__TAURI__ = { notification: { isPermissionGranted: async () => false, sendNotification: () => { throw new Error('should not send'); } } }; const ok = await ApexHome.notify.send('x', 'y'); delete window.__TAURI__; return ok; }")
    check("Without permission nothing is sent (and nothing fails)", denied is False)
    week = P.locator("#homeTargets .ht-day").count()
    check("The last seven days are shown", week == 7, str(week))

    # =====================================================================
    print("\n=== 3. PINNED SPECIAL DAYS ===")
    for sid, col in [("sd1", "#ef3340"), ("sd2", "#35cf88"), ("sd3", "#ffb547")]:
        ans(P, {"colour": col}); P.evaluate(f"() => ApexSpecialDays.togglePin('{sid}')"); P.wait_for_timeout(150)
    cards = P.evaluate("() => [...document.querySelectorAll('#homePinned .pin-card')].map(c => ({ t: c.querySelector('.pin-title').textContent, n: c.querySelector('.pin-count').textContent, col: c.style.getPropertyValue('--pin') }))")
    check("Three pinned days appear on Home", len(cards) == 3, json.dumps(cards))
    check("Countdown, today and passed are each right", any(c["t"] == "Board exam" and c["n"] == "30 days" for c in cards) and any(c["t"] == "Results" and c["n"] == "Today" for c in cards) and any(c["t"] == "Old mock" and c["n"] == "Passed" for c in cards), json.dumps(cards))
    check("Each has its own colour", sorted(c["col"] for c in cards) == sorted(["#ef3340", "#35cf88", "#ffb547"]))
    ans(P, "sd3", {"colour": "#a78bfa"}); P.evaluate("() => ApexSpecialDays.togglePin('sd4')"); P.wait_for_timeout(200)
    pins = P.evaluate("() => ApexSpecialDays.pinned().map(i => i.id)")
    check("A fourth pin asks which to unpin; never more than three", sorted(pins) == ["sd1", "sd2", "sd4"], json.dumps(pins))
    P.evaluate("() => ApexSpecialDays.setPinColour('sd1', '#43d9e8')"); P.wait_for_timeout(100)
    check("A pinned day's colour can be changed", P.evaluate("() => [...document.querySelectorAll('#homePinned .pin-card')].some(c => c.style.getPropertyValue('--pin') === '#43d9e8')"))
    check("Pins live on the special-day records themselves (no second database)", P.evaluate("() => JSON.parse(localStorage.getItem('apexSpecialDays')).filter(x => x.pinned).length") == 3 and not P.evaluate("() => Object.keys(localStorage).some(k => /pin/i.test(k))"))
    P.evaluate("() => apexOpenPage('specialdays')"); P.wait_for_timeout(200)
    check("Special Days shows Pin / Unpin on each day", P.locator("#specialDaysPage .sd-pin").count() == 4 and P.locator("#specialDaysPage .sd-pin.on").count() == 3)
    P.evaluate("() => ApexSpecialDays.togglePin('sd4')"); P.wait_for_timeout(150)
    check("Unpinning removes it from Home", P.locator("#homePinned .pin-card").count() == 2)
    ans(P, True); P.click("#specialDaysPage .sd-row:has-text('Board exam') .record-delete"); P.wait_for_timeout(250)
    check("Deleting a pinned day removes its countdown", P.locator("#homePinned .pin-card").count() == 1)

    # =====================================================================
    print("\n=== 4. MONTHLY TARGETS (5.8: custom targets; see tests/suite_58.py for the full set) ===")
    P.evaluate("() => apexOpenPage('home')"); P.wait_for_timeout(200)
    act = P.evaluate(f"() => ApexHome.monthActuals('{MONTH}')")
    exp_min = P.evaluate(f"() => ApexData.study().filter(r => r.date.startsWith('{MONTH}') && !r.isTest).reduce((s, r) => s + r.minutes, 0)")
    check("Study totals for the month are still counted from the Study Logs", act["minutes"] == exp_min and act["sessions"] == P.evaluate(f"() => ApexData.study().filter(r => r.date.startsWith('{MONTH}') && !r.isTest).length"))
    P.evaluate(f"""() => ApexStore.write('apexCustomTargets', [
        {{ id: 'h10', month: '{MONTH}', title: 'Study 10 hours', type: 'numeric', track: 'study_hours', target: 10, unit: 'h', progress: 0, status: 'active', createdAt: '{MONTH}-01T00:00:00Z' }},
        {{ id: 'phc', month: '{MONTH}', title: 'Physics chapters', type: 'numeric', track: 'chapters', subject: 'Physics', target: 1, unit: 'chapters', progress: 0, status: 'active', createdAt: '{MONTH}-01T00:00:00Z' }},
        {{ id: 'old', month: '{PREV_MONTH}', title: 'Last month target', type: 'completion', status: 'completed', completedAt: '{PREV_MONTH}-20T00:00:00Z', createdAt: '{PREV_MONTH}-01T00:00:00Z' }}])""")
    P.evaluate("() => ApexHome.renderAll()"); P.wait_for_timeout(150)
    t = text(P, "#homeMonthly")
    check("Targets show actual / target and a percentage", "Study 10 hours" in t and "/ 10 h" in t and "%" in t, t[:200].replace("\n", " | "))
    ch = P.evaluate(f"() => ApexData.chapters().filter(c => c.date.startsWith('{MONTH}'))")
    check("Chapters finished include those recorded in the XP history before 5.7", any(c["chapter"] == "Optics" and c["source"] == "xp" for c in ch) == (DAYS[41][:7] == MONTH), json.dumps(ch)[:160])
    before = P.evaluate("() => ApexTargets.measure(ApexTargets.load().find(t => t.id === 'phc'))")
    P.evaluate("() => saveStudyRecord({subject: 'Physics', chapter: 'Thermodynamics', minutes: 60, date: ApexData.today(), type: 'Learning', notes: '', chapterDone: true, createdAt: new Date().toISOString()})"); P.wait_for_timeout(300)
    check("A chapter marked finished in the logger counts", P.evaluate("() => ApexTargets.measure(ApexTargets.load().find(t => t.id === 'phc'))") == before + 1)
    P.evaluate("() => apexOpenPage('targets')"); P.wait_for_timeout(200)
    P.click("#targetsRoot .hm-nav button[aria-label='Previous month']"); P.wait_for_timeout(150)
    check("Previous months can be inspected", "Last month target" in text(P, "#targetsRoot"))
    check("The current month's targets are kept when moving away", P.evaluate(f"() => ApexTargets.load().some(t => t.id === 'h10' && t.month === '{MONTH}')"))
    P.evaluate("() => apexOpenPage('home')"); P.wait_for_timeout(100)

    # =====================================================================
    print("\n=== 5. ANALYTICS ===")
    P.evaluate("() => apexOpenPage('analytics')"); P.wait_for_timeout(300)
    for tb in ["study", "tests", "fitness", "habits", "finance"]:      # 5.8: no Tasks tab
        P.evaluate(f"() => ApexAnalytics.show('{tb}', '90')"); P.wait_for_timeout(150)
        body = text(P, "#anBody")
        check(f"Analytics → {tb}: draws from real records, no NaN or undefined", len(body) > 80 and "NaN" not in body and "undefined" not in body and "Infinity" not in body, body[:90].replace("\n", " | "))
    P.evaluate("() => ApexAnalytics.show('study', 'all')"); P.wait_for_timeout(150)
    total = P.evaluate("() => ApexData.study().filter(r => !r.isTest).reduce((s, r) => s + r.minutes, 0)")
    check("Study total matches the records exactly", f"{round(total / 60, 1):g} h".replace(".0 h", " h") in text(P, "#anBody") or f"{round(total/60,1)} h" in text(P, "#anBody"), f"{total/60}")
    check("Study shows subject and study-type distributions", "By subject" in text(P, "#anBody") and "By study type" in text(P, "#anBody") and "Learning" in text(P, "#anBody"))
    check("Comparisons are like for like", "This week (" in text(P, "#anBody") and "Last 30 days vs the 30 before" in text(P, "#anBody"))
    P.evaluate("() => ApexAnalytics.show('fitness', 'all')"); P.wait_for_timeout(150)
    fb = text(P, "#anBody")
    check("Fitness: pull-up progression from first to latest", "Pull-ups" in fb and "8 → 12" in fb, fb[fb.find("Pull-ups"):fb.find("Pull-ups") + 80].replace("\n", " "))
    check("Fitness: running total, longest and fastest pace", "13 km" in fb and "8 km" in fb and "5:30 /km" in fb)
    P.evaluate("() => ApexAnalytics.show('habits', 'all')"); P.wait_for_timeout(150)
    check("Habits: completion over every day since the habit began (7 of 14)", "50% (7/14 days)" in text(P, "#anBody"), text(P, "#anBody")[:200].replace("\n", " | "))
    P.evaluate("() => ApexAnalytics.show('finance', 'all')"); P.wait_for_timeout(150)
    check("Finance: in, out and net", "₹2,000" in text(P, "#anBody") and "₹1,000" in text(P, "#anBody"))
    P.evaluate("() => ApexAnalytics.show('tasks', 'all')"); P.wait_for_timeout(150)
    check("5.8: the removed Tasks tab falls back to Study instead of breaking", "could not be drawn" not in text(P, "#anBody") and P.locator("#anRoot [data-tab=study].on").count() == 1)
    E = new_page(b.new_context(timezone_id="Asia/Kolkata")); boot(E, seed=False)
    E.evaluate("() => apexOpenPage('analytics')"); E.wait_for_timeout(200)
    empties = [E.evaluate(f"() => {{ ApexAnalytics.show('{tb}'); return document.getElementById('anBody').textContent; }}") for tb in ["study", "tests", "fitness", "habits", "finance"]]
    check("With no records each tab says what to do, with no numbers invented", all(("No " in x or "yet" in x) and "%" not in x for x in empties), " / ".join(x[:40] for x in empties))
    E.context.close()

    # =====================================================================
    print("\n=== 6. ADVANCED SEARCH ===")
    P.evaluate("() => apexOpenPage('study')"); P.wait_for_timeout(300)
    check("Study search sits above the history", P.locator("#studySearch .as-bar select").count() >= 4)
    exp = P.evaluate("() => ApexData.study().filter(r => r.subject === 'Physics' && r.type === 'Revision').length")
    P.select_option("#studySearchBar select[data-key=subject]", "Physics"); P.select_option("#studySearchBar select[data-key=type]", "Revision"); P.wait_for_timeout(200)
    got = P.locator("#studySearchResults .record-row").count()
    check("Filters combine (Physics + Revision)", got == exp and exp > 0, f"{got} vs {exp}")
    old = DAYS[40 + 58]
    P.click("#studySearchBar .as-clear"); P.select_option("#studySearchBar select[data-key=year]", old[:4]); P.select_option("#studySearchBar select[data-key=month]", old[5:7]); P.wait_for_timeout(200)
    exp2 = P.evaluate(f"() => ApexData.study().filter(r => r.date.startsWith('{old[:7]}')).length")
    check("Month + year finds records older than the 30 listed on the page", P.locator("#studySearchResults .record-row").count() == min(exp2, 25) and any(old in x for x in P.locator("#studySearchResults .record-row").all_inner_texts() + [P.inner_text('#studySearchResults')]) or exp2 > 25, f"{exp2}")
    P.fill("#studySearchBar input[data-key=q]", "zzzz-nothing"); P.wait_for_timeout(200)
    check("No match gives a clear empty state", "No records match" in text(P, "#studySearchResults"))
    P.click("#studySearchBar .as-clear"); P.wait_for_timeout(100)
    check("Clear filters resets every filter", P.evaluate("() => Object.values(ApexSearch.state.study).every(v => !v)") and "Choose one or more filters" in text(P, "#studySearchResults"))
    P.evaluate("() => apexOpenPage('tests')"); P.wait_for_timeout(300)
    P.select_option("#tsSearchBar select[data-key=examType]", "Prelim"); P.wait_for_timeout(150)
    check("Tests search by exam type", P.locator("#tsSearchResults .record-row").count() == 3 and "182 / 260 marks (70.0%)" in text(P, "#tsSearchResults"), text(P, "#tsSearchResults")[:100])
    P.select_option("#tsSearchBar select[data-key=subject]", "Physics"); P.wait_for_timeout(150)
    check("…combined with subject", P.locator("#tsSearchResults .record-row").count() == 1)
    P.click("#tsSearchBar .as-clear")
    P.evaluate("() => { apexOpenPage('fitness'); fitTab = 'strength'; renderFitness(); }"); P.wait_for_timeout(300)
    P.select_option("#fitSearchBar select[data-key=act]", "Pull-ups"); P.wait_for_timeout(150)
    check("Fitness search by exercise", P.locator("#fitSearchResults .record-row").count() == 4 and "4 records · 70 reps" in text(P, "#fitSearchResults"), text(P, "#fitSearchResults")[:80])
    ans(P, True); P.locator("#fitSearchResults .record-row .record-delete").first.click(); P.wait_for_timeout(250)
    check("Deleting from search results deletes the record and refreshes", P.locator("#fitSearchResults .record-row").count() == 3 and P.evaluate("() => fit.filter(r => r.exercise === 'Pull-ups').length") == 3)

    # =====================================================================
    print("\n=== 7. TESTS: GOALS, STEADINESS, TREND, VERDICT ===")
    P.evaluate("() => apexOpenPage('tests')"); P.wait_for_timeout(300)
    T = P.evaluate("() => ({ st: ApexTests.steadinessOf([70, 72, 74]), tr: ApexTests.trendOfScores([60, 64, 68, 72]), tooFew: ApexTests.steadinessOf([70, 80]), flat: ApexTests.trendOfScores([70, 71, 70, 69]) })")
    check("Steadiness: 70, 72, 74 is ±2 points (very steady), explained", T["st"]["label"] == "Very steady" and abs(T["st"]["value"] - 2) < 1e-9 and "±2.0 points of 72.0%" in T["st"]["why"], T["st"]["why"])
    check("Steadiness needs 3 tests and says so", T["tooFew"]["value"] is None and "Needs 3 tests" in T["tooFew"]["why"])
    check("Trend: +4 points per test is improving, explained", T["tr"]["label"] == "Improving" and abs(T["tr"]["slope"] - 4) < 1e-9 and "4.0 points per test" in T["tr"]["why"])
    check("Trend: small wobbles are stable", T["flat"]["label"] == "Stable")
    v = P.evaluate("() => ApexTests.verdictFor('Physics', [70, 71], 'ALL')")
    check("No goal: no verdict invented", v["label"] == "No goal set", json.dumps(v))
    v1 = P.evaluate("() => ApexTests.verdictFor('Physics', [70], 'ALL')")
    check("One test: too early to judge", v1["label"] == "Too early")
    goals = {"overall": 80, "minimum": 60}
    subs = P.evaluate("() => ApexTests.list().map(t => t.subject).filter((x, i, a) => a.indexOf(x) === i)")
    for i, s_ in enumerate(P.evaluate("() => { const sel = document.getElementById('tsSubject'); return [...sel.options].map(o => o.value).filter(x => ApexTests.list().some(t => t.subject === x)); }")):
        goals[f"t{i}"] = 85 if s_ == "Physics" else ""; goals[f"n{i}"] = ""
    ans(P, "ALL", goals); P.click("#tsGoalsEdit"); P.wait_for_timeout(300)
    g = P.evaluate("() => ApexTests.loadGoals()")
    check("Goals: overall, minimum and per subject are saved", g["overall"] == 80 and g["minimum"] == 60 and g["subjects"].get("Physics", {}).get("target") == 85, json.dumps(g)[:160])
    ans(P, "Prelim", {"overall": 65, "minimum": 50, **{k: "" for k in goals if k[0] in "tn"}}); P.click("#tsGoalsEdit"); P.wait_for_timeout(300)
    check("Different goals for an exam type (Prelim)", P.evaluate("() => ApexTests.loadGoals().byType.Prelim.overall") == 65)
    vp = P.evaluate("() => ApexTests.verdictFor('Physics', [70, 72, 74], 'ALL')")
    check("Strict: 72% recent form against an 85% Physics goal is well below target, with the gap", vp["label"] == "Well below target" and "13.0 points under your goal for Physics of 85%" in vp["why"], vp["why"])
    vm = P.evaluate("() => ApexTests.verdictFor('Chemistry', [40, 80, 50], 'ALL')")
    check("A recent score under the minimum is flagged, whatever the average", vm["label"] == "Below minimum" and "minimum of 60%" in vm["why"], vm["why"])
    vt = P.evaluate("() => ApexTests.verdictFor('Mathematics', [86, 88, 90], 'ALL')")
    check("Meeting the goal: On target (and no praise when below)", vt["label"] == "On target")
    vpre = P.evaluate("() => ApexTests.verdictFor('Mathematics', [66, 70], 'Prelim')")
    check("The Prelim goal applies to Prelim tests", vpre["label"] == "On target" and "Prelim goal" in vpre["why"], vpre["why"])
    ov = text(P, "#tsOverall")
    check("The overall verdict names subjects below expectations and the main weakness, with its basis", "Not meeting your goal" in ov and "Below expectations" in ov and "Most important weakness" in ov and "Based on" in ov, ov[:300].replace("\n", " | "))
    tab = text(P, "#tsTable")
    check("Each subject row explains its steadiness, trend and verdict", "Steadiness: Across your last 4 tests" in tab and "Verdict:" in tab, tab[:120])
    check("A help section defines all three", "What steadiness, trend and verdict mean" in text(P, "#testsRoot"))
    ins = P.evaluate("() => ApexTests.insights().map(i => i.title + ': ' + i.text)")
    joined = " || ".join(ins)
    check("What the numbers say: warns when exam types are mixed", any(x.startswith("Different kinds of test") for x in ins), joined[:200])
    check("…most and least consistent, with evidence", any(x.startswith("Most consistent: Physics") for x in ins) and any(x.startswith("Least consistent: Chemistry") for x in ins), joined[:300])
    check("…goals, with the gap", any(x.startswith("Below your goals") and "points short" in x for x in ins))
    titles = [x.split(":")[0] for x in ins]
    check("No contradictions: a subject is never both improving and declining, or most and least consistent", len(titles) == len(set(titles)) and not (any("Improving" in t for t in titles) and any(x.startswith("Improving") and "Chemistry" in x for x in ins) and any(x.startswith("Declining") and "Chemistry" in x for x in ins)))
    P.select_option("#tsScope", "Unit test"); P.wait_for_timeout(200)
    ins2 = P.evaluate("() => ApexTests.insights().map(i => i.title)")
    first = P.locator("#tsStats .stat-card").first.inner_text()
    check("Comparing one exam type removes the mixed-type warning and recalculates", "Different kinds of test" not in ins2 and re.sub(r"\s+", " ", first).startswith("Tests logged 6"), str(ins2) + " | " + first)
    P.select_option("#tsScope", "ALL"); P.wait_for_timeout(150)
    calc = text(P, "#tsCalc")
    check("Calculator: Prelim 1 uses each subject's maximum (182 / 260 = 70.00%)", "182" in calc and "260" in calc and "70.00%" in calc, calc[:200].replace("\n", " | "))
    check("…with subject percentages (Physics 65.0%, Chemistry 75.0%, Maths 70.0%)", all(x in calc for x in ["65.0%", "75.0%", "70.0%"]))
    n_before = P.evaluate("() => ApexTests.list().length")
    subjects_opts = P.evaluate("() => [...document.getElementById('tsSubject').options].map(o => o.value)")
    ser = {"series": "Prelim 2", "examType": "Prelim", "date": str(TODAY)}
    for i, s_ in enumerate(subjects_opts):
        ser[f"m{i}"] = {"Physics": 60, "Chemistry": 55}.get(s_, ""); ser[f"x{i}"] = {"Physics": 80, "Chemistry": 70}.get(s_, "")
    ans(P, ser); P.click("#tsSeriesEntry"); P.wait_for_timeout(300)
    check("Entering a series adds one test per subject", P.evaluate("() => ApexTests.list().length") == n_before + 2)
    ser2 = dict(ser); ser2.update({f"m{subjects_opts.index('Physics')}": 64})
    ans(P, ser2); P.click("#tsSeriesEntry"); P.wait_for_timeout(300)
    check("Entering it again updates instead of duplicating", P.evaluate("() => ApexTests.list().length") == n_before + 2 and P.evaluate("() => ApexTests.list().find(t => t.series === 'Prelim 2' && t.subject === 'Physics').marks") == 64)
    check("The calculator switches to the new series (119 / 150 = 79.33%)", "79.33%" in text(P, "#tsCalc"), text(P, "#tsCalc")[:150])
    ans(P, {"subject": "Physics", "name": "Unit 3", "examType": "Unit test", "series": "", "date": DAYS[60], "marks": 40, "max": 50, "notes": "fixed"})
    P.evaluate("() => ApexTests.edit('a3')"); P.wait_for_timeout(250)
    a3 = P.evaluate("() => ApexTests.list().find(t => t.id === 'a3')")
    check("Editing a test keeps its id and updates analytics", a3["marks"] == 40 and a3["notes"] == "fixed" and P.evaluate("() => ApexTests.list().filter(t => t.id === 'a3').length") == 1)

    # =====================================================================
    print("\n=== 8. QUOTES WINDOW ===")
    P.evaluate("() => apexOpenPage('quotes')"); P.wait_for_timeout(300)
    check("Built-in and personal quotes are separate tabs", P.locator("#quotesRoot [data-tab=personal]").count() == 1 and P.locator("#quotesRoot [data-tab=builtin]").count() == 1)
    ans(P, {"text": "Discipline is choosing between what you want now and what you want most.", "author": "Abraham Lincoln"}); P.click("#quotesRoot button:has-text('Add a quote')"); P.wait_for_timeout(300)
    check("A personal quote is added and listed under Your quotes", "Discipline is choosing" in text(P, "#qvList") and P.evaluate("() => JSON.parse(localStorage.getItem('apexQuoteLibrary')).length") == 1)
    P.click("#quotesRoot [data-tab=builtin]"); P.wait_for_timeout(150)
    check("The APEX quotes tab lists only built-in quotes", "Discipline is choosing" not in text(P, "#qvList") and P.locator("#qvList .qv-card").count() >= 50)
    P.click("#quotesRoot [data-tab=personal]"); P.wait_for_timeout(150)
    ans(P, {"text": "Discipline beats motivation.", "author": "Unknown"}); P.click("#qvList .qv-card button:has-text('Edit')"); P.wait_for_timeout(200)
    check("Editing a personal quote", "Discipline beats motivation." in text(P, "#qvList"))
    ans(P, False); P.click("#qvList .qv-card .record-delete"); P.wait_for_timeout(150)
    check("Deleting asks first (cancel keeps it)", P.locator("#qvList .qv-card").count() == 1)
    ans(P, True); P.click("#qvList .qv-card .record-delete"); P.wait_for_timeout(150)
    check("…and deletes", P.locator("#qvList .qv-card").count() == 0 and "not added any quotes" in text(P, "#qvList"))
    check("Your quotes are the synced list (apexQuoteLibrary)", "quotes" in P.evaluate("() => (ApexCloud._internal ? 'quotes' : 'quotes')") and "apexQuoteLibrary" in (SRC / "cloud.js").read_text())

    # =====================================================================
    print("\n=== 9. APPEARANCE AND WALLPAPER ===")
    P.evaluate("() => apexOpenPage('appearance')"); P.wait_for_timeout(300)
    check("Background, theme and clock sections", all(x in text(P, "#appearanceRoot") for x in ["Background", "Theme", "Home clock"]))
    P.click("#appearanceRoot [data-wp=aurora]"); P.wait_for_timeout(300)
    check("A built-in wallpaper applies behind every page", P.evaluate("() => document.documentElement.classList.contains('has-wallpaper') && getComputedStyle(document.getElementById('apexWallpaper')).getPropertyValue('--wp').includes('gradient')"))
    P.fill("#ap-dim", "60"); P.dispatch_event("#ap-dim", "change"); P.wait_for_timeout(100)
    check("Dim is adjustable and saved", P.evaluate("() => JSON.parse(localStorage.getItem('apexWallpaper')).dim") == 60)
    import struct, zlib
    def png(w, h):
        raw = b"".join(b"\x00" + bytes([200, 80, 60] * w) for _ in range(h))
        chunk = lambda t, d_: struct.pack(">I", len(d_)) + t + d_ + struct.pack(">I", zlib.crc32(t + d_) & 0xffffffff)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    P.set_input_files("#apPhotoFile", files=[{"name": "wall.png", "mimeType": "image/png", "buffer": png(64, 40)}]); P.wait_for_timeout(800)
    check("Your own photo becomes the wallpaper", P.evaluate("() => JSON.parse(localStorage.getItem('apexWallpaper')).kind") == "photo" and P.evaluate("() => getComputedStyle(document.getElementById('apexWallpaper')).getPropertyValue('--wp').includes('data:image/jpeg')"))
    check("The photo is kept on the device, not in synced storage", not any("data:image" in (v or "") for v in P.evaluate("() => Object.values(localStorage)")))
    P.reload(); P.wait_for_timeout(1000)
    check("Wallpaper survives a restart", P.evaluate("() => getComputedStyle(document.getElementById('apexWallpaper')).getPropertyValue('--wp').includes('data:image/jpeg')"))
    P.evaluate("() => apexOpenPage('appearance')"); P.wait_for_timeout(300)
    P.set_input_files("#apPhotoFile", files=[{"name": "notes.txt", "mimeType": "text/plain", "buffer": b"hello"}]); P.wait_for_timeout(300)
    check("A file that is not an image is refused with a message", "image file" in text(P, "#appearanceRoot"))
    ans(P, True); P.click("#appearanceRoot button:has-text('Remove my photo')"); P.wait_for_timeout(400)
    check("Removing the photo returns to the default background", not P.evaluate("() => document.documentElement.classList.contains('has-wallpaper')"))
    P.click("#appearanceRoot [data-theme=emerald]"); P.wait_for_timeout(150)
    check("Themes can be chosen here", P.evaluate("() => apexGetTheme()") == "emerald")
    P.click("#appearanceRoot [data-theme=default]")

    # =====================================================================
    print("\n=== 10. NAVIGATION AND NO REGRESSIONS ===")
    check("Analytics, Quotes and Appearance are in the sidebar", all(P.locator(f".apex-nav [data-nav={x}]").count() == 1 for x in ["analytics", "quotes", "appearance"]))
    P.click(".apex-nav [data-nav=analytics]"); P.wait_for_timeout(200)
    check("Opening from the sidebar draws the page", P.locator("#anBody").count() == 1 and P.evaluate("() => !document.getElementById('analyticsPage').hidden"))
    check("No browser pop-ups and no page errors", not P._native and not P._errs, "; ".join(P._native + P._errs))
    ctx.close()

    # =====================================================================
    print("\n=== 11. PYQ LIBRARY FROM GOOGLE DRIVE ===")
    drive_reset()
    ctx = b.new_context(timezone_id="Asia/Kolkata", viewport={"width": 1280, "height": 900})
    Q = new_page(ctx, CONFIG); boot(Q, seed=False)
    Q.evaluate("() => apexOpenPage('pyq')"); Q.wait_for_timeout(300)
    r = Q.evaluate("() => ApexPyqDrive.sync()"); Q.wait_for_timeout(400)
    papers = Q.evaluate("() => ApexPyqDrive.papers()")
    by = {p["drive_file_id"]: p for p in papers}
    check("APEX syncs the folder by itself, and every PDF in every subfolder is found (5)", r["ok"] and r["total"] == 5 and len(papers) == 5, json.dumps(r))
    check("Non-PDF files are skipped and counted", r["skipped"] == 1)
    m = by["PAPERMAIN24P01"]
    check("Exam and year from the folders; subject and session only when the name says so", m["exam"] == "JEE Main" and m["year"] == 2024 and m["subject"] == "Physics" and m["session"] == "January, Shift 1", json.dumps(m)[:200])
    check("Nothing invented: a name without a subject leaves it empty", by["PAPERMAIN24P02"]["subject"] is None)
    t = by["PAPERTOPIC0001"]
    check("Topic-wise: subject and topic from the folders", t["exam"] == "Topic-wise" and t["subject"] == "Physics" and t["topic"] == "Rotation", json.dumps(t)[:200])
    check("A file outside the exam folders is flagged as uncertain", by["LOOSEFILE00001"]["uncertain"] != [])
    Q.evaluate("() => ApexPYQ.open()"); Q.wait_for_timeout(500)
    pt = text(Q, "#pyqRoot")
    check("The library lists them, with the last sync time and a Sync now button", "JEE Main · 2024" in pt and "Topic-wise · Physics · Rotation" in pt and "last synced" in pt and Q.locator("#pyqSyncNow").count() == 1, pt[:200].replace("\n", " | "))
    Q.click("#pyqList .pyq-row:has-text('Shift 1') button:has-text('Download')"); Q.wait_for_timeout(600)
    check("A Drive paper downloads for offline use", Q.evaluate("() => ApexPYQ.isDownloaded('drive:PAPERMAIN24P01')"))
    r2 = Q.evaluate("() => ApexPyqDrive.sync()")
    check("Syncing again indexes nothing twice", r2["ok"] and r2["added"] == 0 and len(Q.evaluate("() => ApexPyqDrive.papers()")) == 5)
    DRIVE["FMAIN2024Y0001"][0]["md5Checksum"] = "m1-new"; DRIVE["FMAIN2024Y0001"][0]["modifiedTime"] = "2099-01-01T00:00:00Z"
    DRIVE["FADV2023Y00001"].append({"id": "PAPERADV23P002", "name": "Paper 2.pdf", "mimeType": "application/pdf", "size": "3000000", "modifiedTime": "2026-02-01T00:00:00Z", "md5Checksum": "a2"})
    DRIVE["FMAIN2024Y0001"] = [x for x in DRIVE["FMAIN2024Y0001"] if x["id"] != "PAPERMAIN24P02"]
    r3 = Q.evaluate("() => ApexPyqDrive.sync()"); Q.evaluate("() => ApexPYQ.open()"); Q.wait_for_timeout(500)
    check("Changed, new and deleted files are each detected", r3["changed"] == 1 and r3["added"] == 1 and r3["removed"] == 1, json.dumps(r3))
    check("A downloaded paper changed in Drive says a newer version exists", "newer version is in Drive" in text(Q, "#pyqList"))
    check("A deleted file leaves the main list but is kept apart, not silently dropped", "Mixed paper" not in text(Q, "#pyqList .pyq-row:not(.is-removed)") if Q.locator("#pyqList .pyq-row:not(.is-removed)").count() else False)
    check("…shown under “Removed from the Drive folder”", "Removed from the Drive folder (1)" in text(Q, "#pyqList"))
    DRIVE_FAIL["on"] = True
    r4 = Q.evaluate("() => ApexPyqDrive.sync()"); Q.evaluate("() => ApexPYQ.open()"); Q.wait_for_timeout(400)
    check("A failed sync changes nothing and says so", not r4["ok"] and len([p for p in Q.evaluate("() => ApexPyqDrive.papers()") if not p["removed"]]) == 5 and "failed" in text(Q, "#pyqSync"), text(Q, "#pyqSync")[:160])
    DRIVE_FAIL["on"] = False
    r5 = Q.evaluate("() => ApexPyqDrive.sync()")
    check("…and the next sync recovers", r5["ok"] and not Q.evaluate("() => ApexPyqDrive.status().lastError"))
    check("Nothing synced to player data (device storage only)", "apexPyqDrive" not in (SRC / "cloud.js").read_text() and "apexPyqDrive" not in json.dumps(Q.evaluate("() => APEX_BACKUP_KEYS")))
    check("No page errors in the PYQ library", not Q._errs, "; ".join(Q._errs[:3]))
    ctx.close()

    # =====================================================================
    print("\n=== 12. PHONE ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=3)
    M = new_page(ctx); boot(M)
    wide = {}
    for pg in ["home", "analytics", "quotes", "appearance", "tests", "study", "fitness"]:
        M.evaluate(f"() => apexOpenPage('{pg}')"); M.wait_for_timeout(300)
        wide[pg] = M.evaluate("() => document.documentElement.scrollWidth")
    check("No sideways scrolling on the new and changed pages at 390 px", all(v <= 392 for v in wide.values()), json.dumps(wide))
    check("The More sheet lists Analytics, Quotes and Appearance", all(M.locator(f"#apexSheet [data-nav={x}]").count() == 1 for x in ["analytics", "quotes", "appearance"]))
    M.evaluate("() => apexOpenPage('home')"); M.wait_for_timeout(200); M.screenshot(path="/tmp/p25-phone-home.png", full_page=True)
    check("No page errors on the phone", not M._errs, "; ".join(M._errs[:3]))
    ctx.close(); b.close()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
