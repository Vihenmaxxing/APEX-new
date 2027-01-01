"""APEX 5.8 — verification suite, on the device.

Clock style, custom monthly targets, long-term goals, the Apex Credits token,
cosmetics (equip, unequip, ownership), Task Control removal, and the PYQ
reader (two-page mode, page-curl turn, rapid input, reduced motion, full
screen). Real headless Chromium, timezone Asia/Kolkata. Serves src/ itself.

    python3 tests/suite_58.py
"""
import base64, datetime as dt, functools, json, pathlib, sys, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent / "src"
PORT = 8795
URL = f"http://localhost:{PORT}/index.html"
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        if self.path.endswith(".mjs"): pass
        super().end_headers()
Quiet.extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}
server = ThreadingHTTPServer(("localhost", PORT), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=server.serve_forever, daemon=True).start()

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

TODAY = dt.datetime.now(ZoneInfo("Asia/Kolkata")).date()
MONTH = str(TODAY)[:7]
PREV = str(TODAY.replace(day=1) - dt.timedelta(days=1))[:7]
def d(n): return str(TODAY - dt.timedelta(days=n))

def make_pdf(pages=7):
    """A small multi-page PDF, written by hand (no extra libraries needed)."""
    objs = ["<</Type/Catalog/Pages 2 0 R>>", None, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    kids = []
    for i in range(pages):
        text = f"BT /F1 48 Tf 72 700 Td (Page {i + 1}) Tj ET BT /F1 14 Tf 72 650 Td (Question {i * 30 + 1}. A particle moves along a straight line.) Tj ET"
        objs.append(f"<</Length {len(text)}>>stream\n{text}\nendstream")
        content = len(objs)
        objs.append(f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents {content} 0 R>>")
        kids.append(len(objs))
    objs[1] = f"<</Type/Pages/Kids[{' '.join(f'{k} 0 R' for k in kids)}]/Count {pages}>>"
    out = b"%PDF-1.4\n"; offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += f"{i} 0 obj\n{o}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode() + b"".join(f"{o:010d} 00000 n \n".encode() for o in offs)
    out += f"trailer<</Size {len(objs) + 1}/Root 1 0 R>>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out
PDF64 = base64.b64encode(make_pdf(7)).decode()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def new_page(reduced=False):
        ctx = browser.new_context(viewport={"width": 1400, "height": 900}, timezone_id="Asia/Kolkata", reduced_motion="reduce" if reduced else "no-preference")
        ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(f"http://localhost:{PORT}") else r.abort())
        pg = ctx.new_page()
        pg.errors = []
        pg.on("pageerror", lambda e: pg.errors.append(str(e)))
        pg.on("console", lambda m: pg.errors.append(m.text) if m.type == "error" and "net::" not in m.text and "Failed to load resource" not in m.text else None)
        return ctx, pg
    def answer(pg, script):
        """Answers the next APEX dialogs: script is JS returning a function (kind, opts) → answer."""
        pg.evaluate(f"window.__APEX_TEST_DIALOG__ = {script}")

    # ==================================================================
    print("\n=== 1. CLOCK APPEARANCE ===")
    ctx, pg = new_page()
    pg.add_init_script("try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('apexClock', JSON.stringify({ format: '24', colour: '#9fd3ff', ambience: 'calm' })); } } catch (e) {}")
    pg.goto(URL); pg.wait_for_timeout(1200)
    check("An older (5.7) clock setting without a style opens as digital, no crash", pg.evaluate("ApexHome.clockPrefs().style") == "digital" and pg.locator("#apexClockTime").count() == 1)
    t = pg.locator("#apexClockTime").inner_text()
    check("The 24-hour preference still works for the digital clock", len(t) == 8 and pg.locator("#apexClockSuffix").inner_text() == "", t)
    pg.evaluate("ApexHome.setClockStyle('analogue')"); pg.wait_for_timeout(300)
    check("Switching to analogue updates the Home clock at once", pg.locator("#apexClock .apex-dial").count() == 1 and pg.locator("#apexClockTime").count() == 0)
    check("The dial has hour, minute and second hands", pg.locator("#apexClock [data-part=hour]").count() == 1 and pg.locator("#apexClock [data-part=min]").count() == 1 and pg.locator("#apexClock [data-part=sec]").count() == 1)
    a1 = pg.get_attribute("#apexClock [data-part=sec]", "transform"); pg.wait_for_timeout(1300); a2 = pg.get_attribute("#apexClock [data-part=sec]", "transform")
    check("The second hand moves every second", a1 != a2, f"{a1} → {a2}")
    now = dt.datetime.now(ZoneInfo("Asia/Kolkata"))
    hdeg = float(pg.get_attribute("#apexClock [data-part=hour]", "transform").split("(")[1].split()[0])
    exp = ((now.hour % 12) + now.minute / 60) * 30
    check("The hour hand points at the right time", abs(hdeg - exp) < 2 or abs(hdeg - exp) > 358, f"{hdeg:.1f} vs {exp:.1f}")
    check("The analogue clock has a spoken label with the time", "Analogue clock showing" in (pg.get_attribute("#apexClockFace", "aria-label") or ""))
    check("The style is saved (synced key apexClock)", json.loads(pg.evaluate("localStorage.getItem('apexClock')") or "{}").get("style") == "analogue")
    pg.reload(); pg.wait_for_timeout(1200)
    check("…and stays analogue after a restart", pg.locator("#apexClock .apex-dial").count() == 1)
    pg.evaluate("apexOpenPage('settings')"); pg.wait_for_timeout(500)
    check("Settings → Appearance has a Clock card with Digital and Analogue", pg.locator("#settingsClock [data-clock-style=digital]").count() == 1 and pg.locator("#settingsClock [data-clock-style=analogue]").count() == 1)
    check("…inside the Appearance section", pg.locator("#set-appearance #settingsClock").count() == 1)
    pg.click("#settingsClock [data-clock-style=digital]"); pg.wait_for_timeout(300)
    check("Choosing Digital in Settings switches the Home clock back", pg.evaluate("ApexHome.clockPrefs().style") == "digital" and pg.locator("#apexClockTime").count() == 1)
    pg.evaluate("apexOpenPage('appearance')"); pg.wait_for_timeout(400)
    check("The Appearance page offers the same choice", pg.locator("#appearanceRoot [data-clock-style=analogue]").count() == 1)
    pg.click("#appearanceRoot [data-clock-style=analogue]"); pg.wait_for_timeout(300)
    check("…and it applies at once", pg.evaluate("ApexHome.clockPrefs().style") == "analogue")
    check("Locked clock faces are not applied (not owned)", pg.evaluate("ApexCosmetics.equip('clockAnalogue','roman')") is False and pg.evaluate("ApexHome.faceFor('analogue')") == "classic")
    pg.evaluate("localStorage.setItem('apexClock', 'not json')"); pg.reload(); pg.wait_for_timeout(1000)
    pg.wait_for_timeout(2500)
    copies = pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('apex.corrupt.apexClock')).length")
    check("A corrupt clock setting falls back to the default without breaking Home", pg.locator("#apexClockFace").count() == 1 and pg.evaluate("ApexHome.clockPrefs().style") == "digital")
    check("…and the bad value is kept and reported once, not copied every second", copies == 1 and len([e for e in pg.errors if "could not be parsed" in e]) == 1, f"{copies} copies")
    check("No other errors on the page", not [e for e in pg.errors if "could not be parsed" not in e], str(pg.errors[:3]))
    ctx.close()

    # ==================================================================
    print("\n=== 2. CUSTOM MONTHLY TARGETS ===")
    ctx, pg = new_page()
    pg.add_init_script(f"""try {{
      localStorage.setItem('apexMonthlyTargets', JSON.stringify([{{ id: '{MONTH}', totalHours: 40, sessions: null, chapters: 6, subjects: {{ Physics: {{ hours: 12, chapters: 2 }} }}, createdAt: '{MONTH}-01T05:00:00.000Z', updatedAt: '{MONTH}-01T05:00:00.000Z' }}]));
      localStorage.setItem('apexStudyRecords', JSON.stringify([]));
    }} catch (e) {{}}""")
    pg.goto(URL); pg.wait_for_timeout(1300)
    mig = pg.evaluate("ApexTargets.load().filter(t => t.migratedFrom === '5.7').map(t => t.title).sort()")
    check("5.7 monthly study targets are carried over (4 targets)", len(mig) == 4, str(mig))
    check("…and the 5.7 record itself is left untouched", json.loads(pg.evaluate("localStorage.getItem('apexMonthlyTargets')"))[0]["totalHours"] == 40)
    pg.reload(); pg.wait_for_timeout(1000)
    check("…only once (no duplicates after a restart)", pg.evaluate("ApexTargets.load().length") == 4)
    pg.evaluate("ApexStore.write('apexCustomTargets', [])")
    pg.evaluate("ApexTargets.migrate57()")
    check("…and a carried-over target you deleted does not come back", pg.evaluate("ApexTargets.load().length") == 0)
    # create through the real dialog
    answer(pg, f"(k, o) => k === 'form' && o.title === 'New monthly target' ? {{ title: 'Complete 10 Physics papers', description: 'Mock papers', month: '{MONTH}', type: 'numeric', target: '10', unit: 'papers', track: 'manual', subject: '', deadline: '' }} : undefined")
    pg.evaluate("apexOpenPage('targets')"); pg.wait_for_timeout(300)
    pg.click("#targetsRoot .mt-tools button:has-text('Add target')"); pg.wait_for_timeout(400)
    t = pg.evaluate("ApexTargets.load().find(t => t.title === 'Complete 10 Physics papers')")
    check("A numeric target can be created with a title, details, value and unit", t and t["target"] == 10 and t["unit"] == "papers" and t["month"] == MONTH, json.dumps(t)[:150])
    answer(pg, f"(k, o) => k === 'form' && o.title === 'New monthly target' ? {{ title: 'Finish the History syllabus', description: '', month: '{MONTH}', type: 'completion', target: '', unit: '', track: 'manual', subject: '', deadline: '{d(3)}' }} : undefined")
    pg.click("#targetsRoot .mt-tools button:has-text('Add target')"); pg.wait_for_timeout(400)
    answer(pg, f"(k, o) => k === 'form' ? {{ title: 'Solve 150 maths problems', description: '', month: '{MONTH}', type: 'numeric', target: '150', unit: 'problems', track: 'manual', subject: '', deadline: '' }} : undefined")
    pg.click("#targetsRoot .mt-tools button:has-text('Add target')"); pg.wait_for_timeout(400)
    check("Several targets in the same month", pg.evaluate(f"ApexTargets.load().filter(t => t.month === '{MONTH}').length") == 3)
    check("A completion target needs no number", pg.evaluate("ApexTargets.load().find(t => t.type === 'completion').target") is None)
    rows = pg.locator("#targetsRoot .mt-item").count()
    check("The page lists them", rows == 3, str(rows))
    check("An overdue target is marked overdue", pg.locator("#targetsRoot .mt-item.is-overdue").count() == 1)
    # validation through the dialog's own validate()
    errs = pg.evaluate("""async () => {
      const out = [];
      window.__APEX_TEST_DIALOG__ = (k, o) => { if (k === 'form') { const base = { title: 'X', description: '', month: o.fields.find(f => f.name === 'month').value, type: 'numeric', unit: '', track: 'manual', subject: '', deadline: '' };
        out.push(o.validate({ ...base, target: '0' }), o.validate({ ...base, target: '-5' }), o.validate({ ...base, target: 'abc' }), o.validate({ ...base, target: '5000000' }),
                 o.validate({ ...base, target: '5', deadline: '2000-01-01' }), o.validate({ ...base, target: '5', title: '   ' }), o.validate({ ...base, target: '5' })); return null; } };
      await ApexTargets.editTarget(null); return out; }""")
    check("Invalid values are refused: 0, negative, text, too large, deadline before the month, empty title", all(errs[:6]) and errs[6] is None, str(errs))
    tid = pg.evaluate("ApexTargets.load().find(t => t.title.startsWith('Complete 10')).id")
    pg.evaluate(f"ApexTargets.addProgress(ApexTargets.load().find(t => t.id === '{tid}'), 1)")
    answer(pg, "(k, o) => k === 'form' && o.title === 'Update progress' ? { value: '7' } : undefined")
    pg.evaluate(f"ApexTargets.updateProgress(ApexTargets.load().find(t => t.id === '{tid}'))"); pg.wait_for_timeout(200)
    check("Progress can be added (+1) and set (7)", pg.evaluate(f"ApexTargets.load().find(t => t.id === '{tid}').progress") == 7)
    neg = pg.evaluate("""async () => { let msg; window.__APEX_TEST_DIALOG__ = (k, o) => { if (o.title === 'Update progress') { msg = o.validate({ value: '-3' }); return null; } };
      await ApexTargets.updateProgress(ApexTargets.load()[0]); return msg; }""")
    check("Negative progress is refused", bool(neg), str(neg))
    st = pg.evaluate(f"ApexTargets.stateOf(ApexTargets.load().find(t => t.id === '{tid}'))")
    check("Progress shows value, target and percentage (7 / 10, 70%)", st["value"] == 7 and st["target"] == 10 and round(st["pct"]) == 70)
    answer(pg, "(k, o) => k === 'form' && o.title === 'Update progress' ? { value: '12' } : undefined")
    pg.evaluate(f"ApexTargets.updateProgress(ApexTargets.load().find(t => t.id === '{tid}'))"); pg.wait_for_timeout(200)
    st = pg.evaluate(f"(() => {{ const t = ApexTargets.load().find(t => t.id === '{tid}'); return {{ s: ApexTargets.stateOf(t), status: t.status, at: !!t.completedAt, progress: t.progress }}; }})()")
    check("Going past the target counts as completed and keeps the real value (12 / 10, 120%)", st["s"]["done"] and st["progress"] == 12 and round(st["s"]["pct"]) == 120 and st["status"] == "completed" and st["at"], json.dumps(st))
    pg.evaluate("ApexTargets.renderPage()")
    check("The page shows 'Completed · exceeded' and the bar is capped at 100%",
          pg.locator(f"#targetsRoot .mt-item[data-id='{tid}'] .mt-pill").inner_text().startswith("Completed") and
          pg.evaluate(f"document.querySelector(\"#targetsRoot .mt-item[data-id='{tid}'] .ht-bar i\").style.width") == "100%")
    cid = pg.evaluate("ApexTargets.load().find(t => t.type === 'completion').id")
    pg.evaluate(f"ApexTargets.setDone(ApexTargets.load().find(t => t.id === '{cid}'), true)")
    check("A completion target can be marked done", pg.evaluate(f"ApexTargets.stateOf(ApexTargets.load().find(t => t.id === '{cid}')).done"))
    answer(pg, f"(k, o) => k === 'form' ? {{ title: 'Finish the History syllabus (all units)', description: 'edited', month: '{MONTH}', type: 'completion', target: '', unit: '', track: 'manual', subject: '', deadline: '' }} : undefined")
    pg.evaluate(f"ApexTargets.editTarget(ApexTargets.load().find(t => t.id === '{cid}'))"); pg.wait_for_timeout(200)
    check("A target can be edited, keeping its completion", pg.evaluate(f"(() => {{ const t = ApexTargets.load().find(t => t.id === '{cid}'); return t.title.endsWith('(all units)') && t.status === 'completed'; }})()"))
    answer(pg, "(k, o) => k === 'confirm' ? true : undefined")
    pg.evaluate(f"ApexTargets.remove(ApexTargets.load().find(t => t.id === '{cid}'))"); pg.wait_for_timeout(200)
    check("A target can be deleted (after a confirmation)", pg.evaluate(f"!ApexTargets.load().some(t => t.id === '{cid}')"))
    conf = pg.evaluate("""async () => { let seen; window.__APEX_TEST_DIALOG__ = (k, o) => { seen = { k, danger: o.danger }; return false; };
      await ApexTargets.remove(ApexTargets.load()[0]); return { seen, still: ApexTargets.load().length }; }""")
    check("Deleting asks first, and Cancel keeps the target", conf["seen"]["k"] == "confirm" and conf["seen"]["danger"] and conf["still"] == 2)
    # counted targets and months
    pg.evaluate(f"""ApexStore.write('apexCustomTargets', ApexStore.read('apexCustomTargets', []).concat([
        {{ id: 'auto1', month: '{MONTH}', title: 'Study 3 hours', type: 'numeric', track: 'study_hours', target: 3, unit: 'h', progress: 0, status: 'active', createdAt: '{d(5)}T00:00:00Z' }},
        {{ id: 'old1', month: '{PREV}', title: 'Last month', type: 'numeric', track: 'manual', target: 5, progress: 5, status: 'completed', completedAt: '{PREV}-20T00:00:00Z', createdAt: '{PREV}-01T00:00:00Z' }},
        {{ id: 'broken', month: '{MONTH}', title: 'Broken', type: 'numeric', target: 0 }}, {{ id: 'broken2', title: 'No month' }} ]))""")
    check("A target that counts study hours starts at 0", pg.evaluate("ApexTargets.measure(ApexTargets.load().find(t => t.id === 'auto1'))") == 0)
    pg.evaluate(f"saveStudyRecord({{ subject: 'Physics', chapter: 'Optics', minutes: 200, date: '{d(0)}', type: 'Learning', notes: '', createdAt: new Date().toISOString() }})"); pg.wait_for_timeout(500)
    m = pg.evaluate("ApexTargets.measure(ApexTargets.load().find(t => t.id === 'auto1'))")
    check("…and fills in from the Study Logs (200 min → 3.33 h, completed)", abs(m - 3.33) < 0.01 and pg.evaluate("ApexTargets.stateOf(ApexTargets.load().find(t => t.id === 'auto1')).done"), str(m))
    check("Malformed stored targets are skipped, never drawn with a broken bar", pg.evaluate("!ApexTargets.load().some(t => t.id.startsWith('broken'))"))
    check("…but they are kept in storage (nothing silently deleted)", pg.evaluate("ApexStore.read('apexCustomTargets').some(t => t.id === 'broken')"))
    pg.evaluate("ApexTargets.renderPage()")
    check("Months are kept apart: this month's page does not show last month's target", pg.locator("#targetsRoot .mt-item[data-id='old1']").count() == 0)
    pg.click("#targetsRoot .mt-history button:has-text('" + dt.date(int(PREV[:4]), int(PREV[5:]), 1).strftime("%B %Y") + "')"); pg.wait_for_timeout(300)
    check("…and earlier months stay available as history", pg.locator("#targetsRoot .mt-item[data-id='old1']").count() == 1)
    pg.evaluate("apexOpenPage('targets')"); pg.wait_for_timeout(200)
    pg.select_option("#mtStatus", "done"); pg.wait_for_timeout(200)
    check("Filtering by status works (Completed)", pg.locator("#targetsRoot .mt-item").count() == pg.locator("#targetsRoot .mt-item.is-done").count() >= 1)
    check("Opening the page again shows this month", pg.locator("#targetsRoot .mt-month").inner_text() == dt.date(int(MONTH[:4]), int(MONTH[5:]), 1).strftime("%B %Y"))
    pg.select_option("#mtStatus", ""); pg.fill("#mtSearch", "maths"); pg.wait_for_timeout(200)
    check("Searching works", pg.locator("#targetsRoot .mt-item").count() == 1)
    pg.evaluate("apexOpenPage('home')"); pg.wait_for_timeout(300)
    check("The Home card shows this month's targets", pg.locator("#homeMonthly .mt-item").count() >= 2 and "Monthly targets" in pg.locator("#homeMonthly h3").inner_text())
    check("Targets are in backups (apexCustomTargets is a backup key)", pg.evaluate("APEX_BACKUP_KEYS.includes('apexCustomTargets') && APEX_BACKUP_KEYS.includes('apexGoals')"))
    check("No errors on the page", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    # ==================================================================
    print("\n=== 3. LONG-TERM GOALS ===")
    ctx, pg = new_page()
    pg.goto(URL); pg.wait_for_timeout(1000)
    check("Goals have their own page in the sidebar", pg.locator("#apexNav [data-open-page=goals]").count() == 1 and pg.locator("#goalsPage").count() == 1)
    pg.evaluate("apexOpenPage('goals')"); pg.wait_for_timeout(200)
    check("An empty state explains what goals are", pg.locator("#goalsRoot .mt-empty").count() == 1)
    answer(pg, "(k, o) => k === 'form' && o.title === 'New long-term goal' ? { title: 'Score 250+ in JEE Main', description: 'Mains, April attempt', type: 'numeric', target: '250', unit: 'marks', startDate: '2026-06-01', targetDate: '2027-04-05' } : undefined")
    pg.click("#goalsRoot button:has-text('Add your first goal')"); pg.wait_for_timeout(300)
    answer(pg, "(k, o) => k === 'form' ? { title: 'Finish NCERT Chemistry', description: '', type: 'completion', target: '', unit: '', startDate: '', targetDate: '' } : undefined")
    pg.evaluate("ApexGoals.edit(null)"); pg.wait_for_timeout(200)
    gs = pg.evaluate("ApexGoals.load()")
    check("Goals can be created: numeric and completion", len(gs) == 2 and {g["type"] for g in gs} == {"numeric", "completion"})
    check("New goals start as Not started", all(g["status"] == "not_started" for g in gs))
    g1 = next(g for g in gs if g["type"] == "numeric")["id"]
    answer(pg, "(k, o) => k === 'form' && o.title === 'Update progress' ? { value: '120' } : undefined")
    pg.evaluate(f"ApexGoals.progress(ApexGoals.load().find(g => g.id === '{g1}'))"); pg.wait_for_timeout(200)
    check("Updating progress moves a goal to In progress", pg.evaluate(f"ApexGoals.load().find(g => g.id === '{g1}').status") == "in_progress")
    pg.evaluate(f"ApexGoals.setStatus(ApexGoals.load().find(g => g.id === '{g1}'), 'paused')"); pg.wait_for_timeout(100)
    check("A goal can be paused", pg.evaluate(f"ApexGoals.load().find(g => g.id === '{g1}').status") == "paused")
    pg.evaluate(f"ApexGoals.resume(ApexGoals.load().find(g => g.id === '{g1}'))"); pg.wait_for_timeout(100)
    check("…and resumed where it was", pg.evaluate(f"ApexGoals.load().find(g => g.id === '{g1}').status") == "in_progress")
    st = pg.evaluate(f"ApexGoals.state(ApexGoals.load().find(g => g.id === '{g1}'))")
    check("Progress and deadline information: 48%, days left, pace", round(st["pct"]) == 48 and st["daysLeft"] is not None and st["expected"] is not None, json.dumps(st)[:150])
    answer(pg, "(k, o) => k === 'form' && o.title === 'Update progress' ? { value: '262' } : undefined")
    pg.evaluate(f"ApexGoals.progress(ApexGoals.load().find(g => g.id === '{g1}'))"); pg.wait_for_timeout(200)
    check("Reaching the target completes the goal", pg.evaluate(f"ApexGoals.load().find(g => g.id === '{g1}').status") == "completed")
    bad = pg.evaluate("""async () => { let r; window.__APEX_TEST_DIALOG__ = (k, o) => { if (k === 'form') { r = [o.validate({ title: 'x', type: 'numeric', target: '0', startDate: '', targetDate: '' }),
         o.validate({ title: 'x', type: 'completion', target: '', startDate: '2027-01-02', targetDate: '2027-01-01' })]; return null; } }; await ApexGoals.edit(null); return r; }""")
    check("Invalid goals are refused (0 target, target date before start)", all(bad), str(bad))
    g2 = next(g for g in gs if g["type"] == "completion")["id"]
    pg.evaluate(f"ApexGoals.archive(ApexGoals.load().find(g => g.id === '{g2}'), true)")
    check("A goal can be archived (kept, out of the way)", pg.evaluate(f"ApexGoals.load().find(g => g.id === '{g2}').archived"))
    pg.evaluate("ApexGoals.render()")
    pg.click("#goalsRoot [data-tab=archived]"); pg.wait_for_timeout(100)
    check("Archived goals have their own tab", pg.locator(f"#goalsRoot .lg-card[data-id='{g2}']").count() == 1)
    answer(pg, "(k, o) => k === 'confirm' ? true : undefined")
    pg.evaluate(f"ApexGoals.remove(ApexGoals.load().find(g => g.id === '{g2}'))"); pg.wait_for_timeout(100)
    check("A goal can be deleted after confirming", pg.evaluate(f"!ApexGoals.load().some(g => g.id === '{g2}')"))
    # independence
    pg.evaluate(f"ApexStore.write('apexCustomTargets', [{{ id: 'tx', month: '{MONTH}', title: 'Target', type: 'completion', status: 'active', createdAt: '{d(2)}T00:00:00Z' }}])")
    before_t = pg.evaluate("JSON.stringify(ApexStore.read('apexCustomTargets'))")
    answer(pg, "(k, o) => k === 'form' ? { title: 'Another goal', description: '', type: 'completion', target: '', unit: '', startDate: '', targetDate: '' } : undefined")
    pg.evaluate("ApexGoals.edit(null)"); pg.wait_for_timeout(100)
    pg.evaluate("ApexGoals.setStatus(ApexGoals.load().find(g => g.title === 'Another goal'), 'completed')")
    check("Creating or completing a goal never changes monthly targets", pg.evaluate("JSON.stringify(ApexStore.read('apexCustomTargets'))") == before_t)
    before_g = pg.evaluate("JSON.stringify(ApexStore.read('apexGoals'))")
    pg.evaluate("ApexTargets.setDone(ApexTargets.load()[0], true)")
    answer(pg, "(k, o) => k === 'confirm' ? true : undefined")
    pg.evaluate("ApexTargets.remove(ApexTargets.load()[0])")
    check("Completing or deleting a target never changes goals", pg.evaluate("JSON.stringify(ApexStore.read('apexGoals'))") == before_g)
    check("Goals sync (collection goals) and targets sync (collection mtargets)", "mtargets" in (SRC / "cloud.js").read_text() and '"goals"' in (SRC / "cloud.js").read_text())
    check("No errors on the page", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    # ==================================================================
    print("\n=== 4. TASK CONTROL IS GONE ===")
    ctx, pg = new_page()
    tasks = [{"id": "task-1", "text": "Old task", "completed": True, "day": d(3), "doneDay": d(3)}, {"id": "task-2", "text": "Unfinished", "completed": False, "day": d(5)}]
    pg.add_init_script(f"""try {{ localStorage.setItem('apexTasks', JSON.stringify({json.dumps(tasks)}));
      localStorage.setItem('apexXPState', JSON.stringify({{ totalXP: 15, awarded: {{ 'task:task-1': 1 }}, settings: {{ penalties: true }}, seeded: true }}));
      localStorage.setItem('apexDailyTargets', JSON.stringify([{{ id: 'dt1', title: 'Clear my list', kind: 'tasks_done', amount: 3, repeat: 'daily', createdAt: '{d(2)}T00:00:00Z' }}])); }} catch (e) {{}}""")
    pg.goto(URL); pg.wait_for_timeout(1500)
    check("No Task Control page", pg.locator("#tasksPage, [data-page-section=tasks]").count() == 0)
    check("No Tasks entry in the sidebar, the More sheet or on Home", pg.locator("[data-open-page=tasks], [data-nav=tasks]").count() == 0)
    check("No task list controls remain", pg.locator("#taskInput, #taskList, #addTaskButton, #taskProgress").count() == 0)
    pg.evaluate("apexOpenPage('tasks')")
    check("Opening the old page name does nothing (no broken page)", pg.evaluate("document.querySelector('.page-view.active-page').dataset.pageSection") == "home")
    check("Saved tasks are kept exactly as they were", json.loads(pg.evaluate("localStorage.getItem('apexTasks')")) == tasks)
    check("XP already earned from tasks is kept", pg.evaluate("xpState.totalXP") >= 15)
    check("Unfinished old tasks cost no XP", not pg.evaluate("xpLedger.some(e => String(e.key || '').startsWith('miss:task:'))"))
    t = pg.evaluate("ApexHome.targetsOn(ApexData.today())")
    check("A 'tasks ticked off' daily target becomes one you tick off by hand", len(t) == 1 and t[0]["kind"] == "manual" and t[0]["title"] == "Clear my list")
    check("'Tasks ticked off' is no longer offered for new daily targets", "tasks_done" not in pg.evaluate("Object.keys(ApexHome.KINDS)"))
    pg.evaluate("apexOpenPage('analytics')"); pg.wait_for_timeout(400)
    check("Analytics has no Tasks tab", pg.locator("#anRoot button:has-text('Tasks')").count() == 0)
    check("The XP page no longer offers XP for tasks", (pg.evaluate("apexOpenPage('progression'), document.getElementById('progressionPage') ? document.getElementById('progressionPage').innerText : document.body.innerText")).find("Complete a task") < 0)
    check("Tasks still sync and stay in backups (kept for history)", pg.evaluate("APEX_BACKUP_KEYS.includes('apexTasks')"))
    js = "".join((SRC / f).read_text() for f in ["script.js", "xp.js", "home57.js", "analytics57.js", "cloud.js", "nav.js", "index.html"])
    check("No code refers to the removed task list functions", not any(x in js for x in ["renderTasks(", "setTaskCompleted", "addTaskButton", "taskInput", "APEXXP.task("]))
    check("No errors on the page", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    # ==================================================================
    print("\n=== 5. APEX CREDITS TOKEN AND COSMETICS ===")
    ctx, pg = new_page()
    pg.add_init_script("""try { localStorage.setItem('apexTheme', 'violet'); localStorage.setItem('apexUiStyle', 'compact'); localStorage.setItem('apexAppIcon', 'ember'); } catch (e) {}""")
    pg.goto(URL); pg.wait_for_timeout(1200)
    c = pg.evaluate("ApexStore.read('apexCosmetics', null)")
    check("5.7's device theme, style and icon are carried into the synced cosmetics", c and c["theme"] == "violet" and c["style"] == "compact" and c["icon"] == "ember", json.dumps(c))
    check("A free theme carried over still applies", pg.evaluate("document.documentElement.getAttribute('data-theme')") == "violet")
    check("A paid style that this account does not own is not applied", pg.evaluate("document.documentElement.getAttribute('data-style')") is None)
    check("Equipping something not owned is refused", pg.evaluate("ApexCosmetics.equip('accent', 'gold')") is False and pg.evaluate("document.documentElement.getAttribute('data-accent')") is None)
    # pretend this account owns some items (the server's list, cached)
    pg.evaluate("""(() => { const s = { user: { id: 'u-test' } }; localStorage.setItem('apexCloudSession', JSON.stringify(s));
      localStorage.setItem('apexProgressionCache', JSON.stringify({ user: 'u-test', data: { balance: 500, level: 3, owned: [{ id: 'accent-gold' }, { id: 'style-sharp' }, { id: 'clock-roman' }, { id: 'badge-flame' }, { id: 'frame-aurora' }, { id: 'font-serif' }, { id: 'icon-forest' }] } })); })()""")
    owned_ok = pg.evaluate("window.ApexProgression ? (ApexProgression.owns = id => ['accent-gold','style-sharp','clock-roman','badge-flame','frame-aurora','font-serif','icon-forest'].includes(id), true) : false")
    check("Owned items can be equipped: accent, style, font, clock face, badge, frame, icon",
          all(pg.evaluate(f"ApexCosmetics.equip('{s}', '{i}')") for s, i in [("accent", "gold"), ("style", "sharp"), ("font", "serif"), ("clockAnalogue", "roman"), ("badge", "flame"), ("frame", "aurora"), ("icon", "forest")]))
    attrs = pg.evaluate("['data-accent','data-style','data-font','data-frame','data-badge'].map(a => document.documentElement.getAttribute(a))")
    check("…and each one really changes the app", attrs == ["gold", "sharp", "serif", "aurora", "flame"], str(attrs))
    check("The accent colour reaches the buttons", pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--red').trim()") == "#f5c04a")
    check("The heading font changes", "Georgia" in pg.evaluate("getComputedStyle(document.querySelector('.home-intro h2')).fontFamily"))
    check("The browser tab icon changes", pg.evaluate("document.querySelector(\"link[rel~='icon']\").href").endswith("icons/rewards/forest-64.png"))
    pg.evaluate("ApexHome.setClockStyle('analogue')"); pg.wait_for_timeout(300)
    check("The equipped clock face is used on Home (Roman dial)", pg.locator("#apexClock .apex-dial.dial-roman").count() == 1)
    check("Your choices are saved in the synced cosmetics", pg.evaluate("ApexStore.read('apexCosmetics').accent") == "gold")
    pg.evaluate("ApexCosmetics.unequip('accent')")
    check("Unequipping goes back to the theme's colour", pg.evaluate("document.documentElement.getAttribute('data-accent')") is None)
    pg.evaluate("ApexCosmetics.startPreview('accent', 'mint')")
    check("A preview applies without saving", pg.evaluate("document.documentElement.getAttribute('data-accent')") == "mint" and pg.evaluate("ApexStore.read('apexCosmetics').accent") == "")
    pg.evaluate("ApexCosmetics.endPreview()")
    check("…and ends cleanly", pg.evaluate("document.documentElement.getAttribute('data-accent')") is None)
    pg.evaluate("apexOpenPage('rewards')"); pg.wait_for_timeout(400)
    check("Rewards shows the player mark with the equipped frame and badge", pg.locator("#rewardsRoot .apex-mark .frame-aurora").count() == 1 and pg.locator("#rewardsRoot .apex-mark .badge-flame").count() == 1)
    check("The balance uses the new token, not ◆", pg.locator("#rewardsRoot .rw-balance .apex-token").count() == 1)
    pages = ["home", "rewards", "settings", "progression", "fitness", "appearance", "targets", "goals"]
    found = []
    for p_ in pages:
        pg.evaluate(f"apexOpenPage('{p_}')"); pg.wait_for_timeout(250)
        if "◆" in pg.evaluate("document.body.innerText"): found.append(p_)
    check("The old ◆ symbol appears nowhere in the app", not found, str(found))
    check("…nor anywhere in the code", not any("◆" in (SRC / f).read_text() for f in ["index.html", "progression.js", "nav.js", "script.js"]))
    check("The header button shows the token", pg.locator("#headerCredits .apex-token").count() == 1)
    pg.evaluate("apexOpenPage('settings')"); pg.wait_for_timeout(300)
    check("Settings lists every kind of cosmetic you own", pg.locator("#settingsRewards [data-slot=accent]").count() >= 7 and pg.locator("#settingsRewards [data-slot=frame]").count() >= 6)
    check("No errors on the page", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    # ==================================================================
    print("\n=== 6. THE PYQ READER ===")
    def open_reader(pg, mode):
        pg.evaluate(f"""async () => {{ const bin = atob('{PDF64}'); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
            localStorage.setItem('apexReaderMode', '{mode}'); window.__r = await ApexPdfViewer.open(new Blob([u], {{ type: 'application/pdf' }}), {{ title: 'Test paper', saveName: 'test.pdf' }}); }}""")
        pg.wait_for_timeout(1200)
    ctx, pg = new_page()
    pg.goto(URL); pg.wait_for_timeout(1000)
    open_reader(pg, "single")
    check("The reader opens a PDF with APEX's own viewer (pdf.js), not a frame", pg.locator(".apex-reader[open] canvas.rd-canvas").count() == 1 and pg.locator(".apex-reader iframe").count() == 0)
    check("It shows the page count (7) and page 1", pg.locator(".rd-of").inner_text() == "of 7" and pg.input_value(".rd-page") == "1")
    check("The page really is drawn (not blank)", pg.evaluate("(() => { const c = document.querySelector('.rd-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 100) dark++; return dark > 50; })()"))
    pg.click(".rd-bar button[aria-label='Next page']"); pg.wait_for_timeout(400)
    check("Single page: Next goes to page 2 with no animation", pg.input_value(".rd-page") == "2" and pg.locator(".rd-leaf").count() == 0)
    pg.fill(".rd-page", "5"); pg.press(".rd-page", "Enter"); pg.wait_for_timeout(400)
    check("Typing a page number jumps there", pg.evaluate("__r.page") == 5)
    w1 = pg.evaluate("document.querySelector('.rd-canvas').getBoundingClientRect().width")
    pg.click(".rd-bar button[aria-label='Zoom in']"); pg.wait_for_timeout(500)
    w2 = pg.evaluate("document.querySelector('.rd-canvas').getBoundingClientRect().width")
    check("Zoom works (page grows)", w2 > w1 * 1.1, f"{w1:.0f} → {w2:.0f}")
    pg.click(".rd-bar .rd-fit"); pg.wait_for_timeout(400)
    pg.click(".rd-bar .rd-mode"); pg.wait_for_timeout(700)
    check("Two-page mode shows a spread (pages 5 and 6)", pg.locator(".rd-book .rd-page-slot").count() == 2 and pg.evaluate("[...document.querySelectorAll('.rd-page-slot')].map(s => s.dataset.page).join()") == "5,6")
    pg.evaluate("window.__APEX_TURN_MS = 1500"); pg.evaluate("__r.goTo(1)"); pg.wait_for_timeout(500)
    pg.evaluate("__r.go(1)"); pg.wait_for_timeout(600)
    mid = pg.evaluate("""(() => { const leaf = document.querySelector('.rd-leaf'); if (!leaf) return null;
        const strips = [...leaf.querySelectorAll('.rd-strip')]; const ang = strips.map(s => parseFloat((s.style.transform.match(/-?[\\d.]+/) || [0])[0]));
        return { strips: strips.length, base: ang[0], extra: ang.slice(1).reduce((a, b) => a + Math.abs(b), 0), backs: leaf.querySelectorAll('.rd-face.back canvas').length,
                 shaded: [...leaf.querySelectorAll('.rd-shade')].some(s => parseFloat(s.style.opacity) > 0.02) }; })()""")
    check("Mid-turn, the page is a real curl: many hinged strips, bent beyond the base angle", mid and mid["strips"] >= 12 and abs(mid["base"]) > 10 and mid["extra"] > 5, json.dumps(mid))
    check("…showing the next page on its back, with shading", mid and mid["backs"] >= 12 and mid["shaded"])
    check("…it is not a slide: the spread itself never moves", pg.evaluate("getComputedStyle(document.querySelector('.rd-book')).transform") in ("none", "matrix(1, 0, 0, 1, 0, 0)"))
    pg.evaluate("for (let i = 0; i < 8; i++) __r.go(1)")
    pg.wait_for_timeout(1700)
    st = pg.evaluate("({ page: __r.page, turning: __r.turning, leaves: document.querySelectorAll('.rd-leaf').length, slots: [...document.querySelectorAll('.rd-page-slot')].map(s => s.dataset.page).join() })")
    check("Pressing Next 8 times during a turn turns only once, and nothing is left half-turned", st == {"page": 3, "turning": False, "leaves": 0, "slots": "3,4"}, json.dumps(st))
    pg.evaluate("__r.go(-1)"); pg.wait_for_timeout(500)
    back = pg.evaluate("(() => { const l = document.querySelector('.rd-leaf'); return l ? l.className : null; })()")
    pg.wait_for_timeout(1300)
    check("Turning back curls the left page the other way", back and "back" in back and pg.evaluate("__r.page") == 1, str(back))
    pg.evaluate("window.__APEX_TURN_MS = 0")
    pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(1100)
    check("The keyboard turns pages (→)", pg.evaluate("__r.page") == 3)
    pg.keyboard.press("End"); pg.wait_for_timeout(500)
    check("The last spread can hold a single page (7)", pg.evaluate("[...document.querySelectorAll('.rd-page-slot')].map(s => s.dataset.page || 'blank').join()") == "7,blank")
    check("Next is disabled on the last page", pg.is_disabled(".rd-bar button[aria-label='Next page']"))
    pg.click(".rd-bar .rd-full"); pg.wait_for_timeout(500)
    check("Full screen fills the window", pg.evaluate("(() => { const r = document.querySelector('.apex-reader').getBoundingClientRect(); return r.width >= innerWidth - 1 && r.height >= innerHeight - 1; })()"))
    check("…with a visible way out", pg.is_visible(".rd-exit-full"))
    check("…and page navigation still works", (pg.keyboard.press("Home"), pg.wait_for_timeout(400), pg.evaluate("__r.page"))[2] == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(400)
    check("Escape leaves full screen first, without closing the reader", not pg.evaluate("__r.full") and pg.locator(".apex-reader[open]").count() == 1)
    pg.keyboard.press("f"); pg.wait_for_timeout(300)
    pg.click(".rd-exit-full"); pg.wait_for_timeout(300)
    check("F enters full screen and the exit button leaves it", not pg.evaluate("__r.full"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    check("A second Escape closes the reader and cleans up", pg.locator(".apex-reader").count() == 0)
    check("No errors in the reader", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    ctx, pg = new_page(reduced=True)
    pg.goto(URL); pg.wait_for_timeout(900)
    open_reader(pg, "spread")
    pg.evaluate("window.__leafSeen = false; new MutationObserver(() => { if (document.querySelector('.rd-leaf')) window.__leafSeen = true; }).observe(document.body, { childList: true, subtree: true })")
    pg.evaluate("__r.go(1)"); pg.wait_for_timeout(700)
    check("With reduced motion, pages change with a short fade, no curl", pg.evaluate("__r.page") == 3 and not pg.evaluate("window.__leafSeen"))
    check("No errors with reduced motion", not pg.errors, str(pg.errors[:3]))
    ctx.close()

    # the reader is used by the PYQ library, and falls back if pdf.js cannot load
    ctx, pg = new_page()
    ctx.route("**/vendor/pdfjs/pdf.min.mjs", lambda r: r.abort())
    pg.goto(URL); pg.wait_for_timeout(900)
    pg.evaluate(f"""async () => {{ const bin = atob('{PDF64}'); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        window.__f = await ApexPdfViewer.open(new Blob([u], {{ type: 'application/pdf' }}), {{ title: 'x' }}); }}""")
    pg.wait_for_timeout(500)
    check("If the reader cannot load, the 5.7 viewer opens instead", pg.locator("dialog.pyq-viewer iframe").count() == 1)
    ctx.close()
    check("The PYQ library opens papers in the new reader", "ApexPdfViewer.open" in (SRC / "pyq.js").read_text())
    check("pdf.js is bundled with APEX (works offline and in the Windows app)", (SRC / "vendor/pdfjs/pdf.min.mjs").exists() and (SRC / "vendor/pdfjs/pdf.worker.min.mjs").exists())
    tconf = json.loads((SRC.parent / "src-tauri/tauri.conf.json").read_text())
    check("The Windows app's security policy allows the bundled reader (scripts from APEX itself)", "script-src 'self'" in tconf["app"]["security"]["csp"])
    check("The Windows app may switch full screen", "core:window:allow-set-fullscreen" in (SRC.parent / "src-tauri/capabilities/default.json").read_text())
    check("Version 5.8.0 everywhere", tconf["version"] == "5.8.0" and 'APEX_APP_VERSION = "5.8"' in (SRC / "platform.js").read_text() and 'apex-5.8.0' in (SRC / "sw.js").read_text())
    browser.close()

server.shutdown()
passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
