"""APEX 5.7 — Part 1 verification suite (on the device: APEX dialogs, editing
and deleting records, task completion days, Rewards states without cloud).

Real headless Chromium, timezone Asia/Kolkata, desktop and phone widths.
Any browser confirm/prompt/alert box fails the run.

    python3 tests/suite_57_part1.py
"""
import functools, json, pathlib, re, sys, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent / "src"
PORT = 8792
URL = f"http://localhost:{PORT}/index.html"
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(("localhost", PORT), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=server.serve_forever, daemon=True).start()

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

SEED = """() => {
  const t = new Date(); const k = d => d.toISOString().slice(0, 10); const today = k(new Date(t.getTime() + 5.5*3600e3));
  /* 5.8: Task Control is removed; the dialog checks run on monthly targets. */
  localStorage.setItem('apexCustomTargets', JSON.stringify([
    {id: 'mt-a', month: today.slice(0, 7), title: 'Finish physics worksheet', type: 'completion', status: 'active', createdAt: t.toISOString()},
    {id: 'mt-b', month: today.slice(0, 7), title: 'Email the coach', type: 'completion', status: 'active', createdAt: t.toISOString()}]));
  localStorage.setItem('apexHabits', JSON.stringify([{id: 'hab-1', name: 'Read 20 minutes', description: 'Fiction or non-fiction', category: 'Mental', createdAt: '2026-11-01T00:00:00Z'}]));
  localStorage.setItem('apexHabitLogs', JSON.stringify([{habitId: 'hab-1', date: today, completed: true, note: ''}]));
  localStorage.setItem('apexFitnessRecords', JSON.stringify([
    {id: 'fit-1', kind: 'strength', exercise: 'Push-ups', sets: [20, 15], totalReps: 35, date: today, notes: '', createdAt: t.toISOString()},
    {id: 'fit-2', kind: 'strength', exercise: 'Pull-ups', sets: [8], totalReps: 8, date: today, notes: '', createdAt: t.toISOString()}]));
  localStorage.setItem('apexTestScores', JSON.stringify([
    {id: 'ts-1', subject: 'Physics', name: 'Prelim 1', date: today, marks: 52, max: 80, notes: '', createdAt: t.toISOString()},
    {id: 'ts-2', subject: 'Chemistry', name: 'Prelim 1', date: today, marks: 60, max: 80, notes: '', createdAt: t.toISOString()}]));
  localStorage.setItem('apexFinanceTx', JSON.stringify([
    {id: 'fx-1', kind: 'out', amount: 250, category: 'Food', note: 'Lunch', date: today, createdAt: t.toISOString()},
    {id: 'fx-2', kind: 'in', amount: 1000, category: 'Pocket money', note: '', date: today, createdAt: t.toISOString()}]));
  localStorage.setItem('apexSpecialDays', JSON.stringify([
    {id: 'sd-1', title: 'Board exam: Physics', date: '2027-03-02', description: '', category: 'exam', repeat: 'once', createdAt: t.toISOString()}]));
}"""

NO_CLOUD = "window.APEX_CLOUD_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };"
def new_page(ctx):
    # The repository's cloud-config.js holds the real project; these checks
    # run on the device only, so it is replaced with an empty one.
    ctx.route("**/cloud-config.js", lambda r: r.fulfill(status=200, body=NO_CLOUD, headers={"content-type": "application/javascript"}))
    p = ctx.new_page(); p._errs = []; p._native = []
    p.on("pageerror", lambda e: p._errs.append(str(e).split("\n")[0]))
    def native(d): p._native.append(d.type + ": " + d.message[:60]); d.dismiss()
    p.on("dialog", native)
    return p
def boot(p, seed=True):
    if seed:
        p.goto(f"http://localhost:{PORT}/manifest.webmanifest"); p.evaluate(SEED)
    p.goto(URL)
    p.wait_for_function("() => typeof studyStorageMode !== 'undefined' && studyStorageMode !== 'pending'", timeout=8000)
    p.wait_for_timeout(900)
def dlg(p): return p.locator("dialog.apex-dlg[open]")
def wait_dlg(p): p.wait_for_selector("dialog.apex-dlg[open]", timeout=3000); p.wait_for_timeout(60)

with sync_playwright() as pw:
    b = pw.chromium.launch()

    # =====================================================================
    print("\n=== A. NO BROWSER POP-UPS ANYWHERE ===")
    found = []
    for f in sorted(SRC.glob("*.js")):
        if f.name == "dialogs.js": continue
        code = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), f.read_text(encoding="utf-8"), flags=re.S)
        for i, line in enumerate(code.splitlines(), 1):
            if re.search(r"(?<![\w.])(confirm|prompt|alert)\s*\(", re.sub(r"//.*$", "", line)): found.append(f"{f.name}:{i}")
    check("No confirm(), prompt() or alert() left in the app's code", not found, ", ".join(found[:5]))
    check("The old habit-only dialog is gone from the page", "confirmDialog" not in (SRC / "index.html").read_text())

    ctx = b.new_context(timezone_id="Asia/Kolkata", viewport={"width": 1440, "height": 900})
    P = new_page(ctx); boot(P)
    check("Clean launch: no errors, no failed start-up steps", not P._errs and P.evaluate("() => ApexBoot.failures.length") == 0, "; ".join(P._errs[:2]))

    # =====================================================================
    print("\n=== B. DIALOGS: EDIT AND DELETE (5.8: on a monthly target; Task Control was removed) ===")
    P.evaluate("() => apexOpenPage('targets')"); P.wait_for_timeout(200)
    row = lambda name: f"#targetsRoot .mt-item:has-text('{name}')"
    P.click(row("Email the coach") + " button:has-text('Edit')"); wait_dlg(P)
    check("Edit opens an APEX dialog naming the target", "Email the coach" in dlg(P).inner_text() and dlg(P).locator("input").first.input_value() == "Email the coach")
    styles = P.evaluate("""() => { const d = document.querySelector('dialog.apex-dlg[open]'), cs = getComputedStyle(d), btn = d.querySelector('.apex-dlg-confirm'), card = document.querySelector('.card');
      return { radius: cs.borderTopLeftRadius, cardRadius: card ? getComputedStyle(card).borderTopLeftRadius : '', font: cs.fontFamily, btnRadius: getComputedStyle(btn).borderTopLeftRadius,
               ctl: getComputedStyle(document.documentElement).getPropertyValue('--r-ctl').trim(), bg: cs.backgroundImage } }""")
    check("The dialog uses APEX's card corners, control corners and surface", styles["radius"] == styles["cardRadius"] == "18px" and styles["btnRadius"] == styles["ctl"] and "gradient" in styles["bg"], json.dumps(styles)[:160])
    P.keyboard.press("Escape"); P.wait_for_timeout(150)
    check("Escape cancels and changes nothing", dlg(P).count() == 0 and P.evaluate("() => ApexTargets.load().find(t => t.id === 'mt-b').title") == "Email the coach")
    P.click(row("Email the coach") + " button:has-text('Edit')"); wait_dlg(P)
    dlg(P).locator("input").first.fill("   "); dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(100)
    check("An empty name is refused with a message in the dialog", dlg(P).locator(".apex-dlg-error").inner_text().strip() != "")
    dlg(P).locator("input").first.fill("Email the coach about Saturday"); dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(200)
    check("Saving updates the target and keeps its id", P.evaluate("() => { const t = JSON.parse(localStorage.getItem('apexCustomTargets')).find(t => t.id === 'mt-b'); return t && t.title; }") == "Email the coach about Saturday")
    check("A short confirmation appears", "Target updated" in P.inner_text("#apexFeedback"))
    P.click(row("Finish physics") + " button:has-text('Mark done')"); P.wait_for_timeout(150)
    tk = P.evaluate("() => ApexTargets.load().find(t => t.id === 'mt-a')")
    check("Marking a target done records when", tk["status"] == "completed" and bool(tk.get("completedAt")), json.dumps(tk)[:120])
    P.click(row("Finish physics") + " button:has-text('Mark not done')"); P.wait_for_timeout(150)
    check("Marking it not done removes that", "completedAt" not in P.evaluate("() => ApexTargets.load().find(t => t.id === 'mt-a')"))
    P.click(row("Finish physics") + " .record-delete"); wait_dlg(P)
    focused = P.evaluate("() => document.activeElement && document.activeElement.textContent")
    check("Deleting asks first, names the target, and starts on Cancel", "Finish physics worksheet" in dlg(P).inner_text() and focused == "Cancel", focused)
    P.keyboard.press("Enter"); P.wait_for_timeout(150)
    check("Enter on the starting button cancels: the target stays", P.evaluate("() => ApexTargets.load().length") == 2)
    P.click(row("Finish physics") + " .record-delete"); wait_dlg(P)
    P.mouse.click(5, 5); P.wait_for_timeout(150)
    check("Clicking outside the dialog cancels", dlg(P).count() == 0 and P.evaluate("() => ApexTargets.load().length") == 2)
    P.click(row("Finish physics") + " .record-delete"); wait_dlg(P)
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(200)
    check("Confirming deletes the target, from storage too", P.evaluate("() => JSON.parse(localStorage.getItem('apexCustomTargets')).map(t => t.id)") == ["mt-b"])

    # =====================================================================
    print("\n=== C. STUDY, HABITS, FITNESS ===")
    P.evaluate("""() => saveStudyRecord({subject: 'Physics', chapter: 'Optics', minutes: 90, date: localDateKey(), type: 'Revision', notes: '', createdAt: new Date().toISOString()})
                       .then(() => saveStudyRecord({subject: 'Maths', chapter: 'Limits', minutes: 45, date: localDateKey(), type: 'Learning', notes: '', createdAt: new Date().toISOString()}))"""); P.wait_for_timeout(200)
    P.evaluate("() => { apexOpenPage('study'); renderStudyRecords(); renderAnalytics(); }"); P.wait_for_timeout(250)
    total_before = P.evaluate("() => studyRecords.reduce((a, r) => a + Number(r.minutes), 0)")
    P.click("#studyRecords .record-row:has-text('Optics') .record-delete"); wait_dlg(P)
    t = dlg(P).inner_text()
    check("Study delete names the record (subject, chapter, type, time)", all(x in t for x in ["Physics — Optics", "Revision", "1h 30m"]), t[:120].replace("\n", " | "))
    dlg(P).locator(".apex-dlg-cancel").click(); P.wait_for_timeout(100)
    check("Cancel keeps the study record", P.evaluate("() => studyRecords.length") == 2)
    P.click("#studyRecords .record-row:has-text('Optics') .record-delete"); wait_dlg(P)
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(400)
    check("Deleting removes it and totals update (135 → 45 min)", total_before == 135 and P.evaluate("() => studyRecords.reduce((a, r) => a + Number(r.minutes), 0)") == 45)

    P.evaluate("() => apexOpenPage('habits')"); P.wait_for_timeout(200)
    P.click("#habitsPage .habit-actions button:has-text('Edit')"); wait_dlg(P)
    check("Habit edit is an APEX form with name and description", dlg(P).locator("input").input_value() == "Read 20 minutes" and dlg(P).locator("textarea").input_value() == "Fiction or non-fiction")
    dlg(P).locator("input").fill(""); dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(100)
    check("An empty habit name is refused inside the dialog", "needed" in dlg(P).locator(".apex-dlg-error").inner_text())
    dlg(P).locator("input").fill("Read 30 minutes"); dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(200)
    check("The habit is renamed and its history kept", P.evaluate("() => habits[0].name === 'Read 30 minutes' && habitLogs.length === 1"))
    P.click("#habitsPage .habit-actions button:has-text('Delete')"); wait_dlg(P)
    check("Habit delete names the habit and counts its check-ins", "Read 30 minutes" in dlg(P).inner_text() and "1 completed check-in" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(200)
    check("Deleting the habit removes it and its history", P.evaluate("() => habits.length === 0 && habitLogs.length === 0"))

    P.evaluate("() => { apexOpenPage('fitness'); fitTab = 'strength'; renderFitness(); }"); P.wait_for_timeout(250)
    P.click("#fitRoot .record-row:has-text('Pull-ups') .record-delete"); wait_dlg(P)
    check("Fitness delete names the exercise and reps", "Pull-ups — 8 reps" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(250)
    check("The fitness record is gone and the rest kept", P.evaluate("() => fit.map(r => r.id)") == ["fit-1"])

    # =====================================================================
    print("\n=== D. TESTS, FINANCE, SPECIAL DAYS (deleted without asking in 5.6) ===")
    P.evaluate("() => apexOpenPage('tests')"); P.wait_for_timeout(250)
    P.click("#tsHistory [data-del='ts-1']"); wait_dlg(P)
    t = dlg(P).inner_text()
    check("Test delete now asks first and shows marks and percentage", "Physics — Prelim 1" in t and "52/80 (65.0%)" in t, t[:100].replace("\n", " | "))
    dlg(P).locator(".apex-dlg-cancel").click(); P.wait_for_timeout(100)
    check("Cancel keeps the test", len(P.evaluate("() => JSON.parse(localStorage.getItem('apexTestScores'))")) == 2)
    P.click("#tsHistory [data-del='ts-1']"); wait_dlg(P); dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(250)
    check("Confirming deletes the test and the page recalculates", [x["id"] for x in P.evaluate("() => JSON.parse(localStorage.getItem('apexTestScores'))")] == ["ts-2"]
          and "Physics" not in P.inner_text("#tsHistory"))
    P.evaluate("() => apexOpenPage('finance')"); P.wait_for_timeout(250)
    P.click("#fnHistory [data-del='fx-1']"); wait_dlg(P)
    check("Finance delete asks first and names the entry", "Spent" in dlg(P).inner_text() and "Food" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(250)
    check("The entry is deleted", [x["id"] for x in P.evaluate("() => JSON.parse(localStorage.getItem('apexFinanceTx'))")] == ["fx-2"])
    P.evaluate("() => apexOpenPage('specialdays')"); P.wait_for_timeout(250)
    P.click("#specialDaysPage .sd-row:has-text('Board exam') .record-delete"); wait_dlg(P)
    check("Special-day delete names the day and its date", "Board exam: Physics" in dlg(P).inner_text() and "2027-03-02" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(250)
    check("The special day is deleted", P.evaluate("() => JSON.parse(localStorage.getItem('apexSpecialDays')).length") == 0)

    # =====================================================================
    print("\n=== E. ONE DIALOG AT A TIME; REWARDS WITHOUT CLOUD ===")
    P.evaluate("() => { window._a = ApexDialog.confirm({ title: 'First' }); window._b = ApexDialog.confirm({ title: 'Second' }); }"); P.wait_for_timeout(150)
    check("A second dialog waits for the first", dlg(P).count() == 1 and "First" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-confirm").click(); P.wait_for_timeout(150)
    check("…then appears", dlg(P).count() == 1 and "Second" in dlg(P).inner_text())
    dlg(P).locator(".apex-dlg-cancel").click(); P.wait_for_timeout(100)
    check("Each resolves with its own answer", P.evaluate("async () => [await window._a, await window._b]") == [True, False])
    P.evaluate("() => apexOpenPage('rewards')"); P.wait_for_timeout(300)
    txt = P.inner_text("#rewardsRoot")
    check("Rewards without cloud: explains, no endless loading", "need an APEX account" in txt and not P.locator(".rw-skeleton").count())
    check("No browser pop-up appeared at any point", not P._native, "; ".join(P._native))
    check("No page errors", not P._errs, "; ".join(P._errs[:3]))
    ctx.close()

    # =====================================================================
    print("\n=== F. PHONE ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata", viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=3)
    M = new_page(ctx); boot(M)
    M.evaluate("() => apexOpenPage('tests')"); M.wait_for_timeout(250)
    M.click("#tsHistory [data-del='ts-2']"); wait_dlg(M)
    box = M.evaluate("""() => { const d = document.querySelector('dialog.apex-dlg[open]').getBoundingClientRect();
      const bs = [...document.querySelectorAll('dialog.apex-dlg[open] .apex-dlg-actions button')].map(b => b.getBoundingClientRect());
      return { left: d.left, right: d.right, w: innerWidth, minH: Math.min(...bs.map(b => b.height)), fullW: bs.every(b => b.width > d.width - 60), docW: document.documentElement.scrollWidth } }""")
    check("The dialog fits the phone screen", box["left"] >= 8 and box["right"] <= box["w"] - 8 and box["docW"] <= 390, json.dumps(box))
    check("Buttons are stacked, full width and at least 44 px tall", box["fullW"] and box["minH"] >= 44, json.dumps(box))
    M.screenshot(path="/tmp/apex57-phone-dialog.png")
    dlg(M).locator(".apex-dlg-cancel").click()
    check("No browser pop-ups or page errors on the phone", not M._native and not M._errs, "; ".join(M._native + M._errs))
    ctx.close(); b.close()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
