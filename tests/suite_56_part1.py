"""APEX 5.6 — Part 1 verification suite.

Runs every check in real headless Chromium against the application in src/,
served over HTTP by this script, with the timezone set to Asia/Kolkata
(UTC+5:30) so local-versus-UTC date bugs surface.

    pip install playwright && playwright install chromium
    python3 tests/suite_56_part1.py
"""
import csv, io, json, pathlib, sys, threading, functools
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent / "src"
PORT = 8791
BASE = f"http://localhost:{PORT}"
URL = f"{BASE}/index.html"

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(("localhost", PORT), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=server.serve_forever, daemon=True).start()

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

def new_page(ctx):
    p = ctx.new_page()
    p._errs = []
    p.on("pageerror", lambda e: p._errs.append(str(e).split("\n")[0]))
    p.on("dialog", lambda d: d.accept()); p.add_init_script("window.__APEX_TEST_DIALOG__ = (kind, o) => kind === 'confirm' ? true : kind === 'choose' ? ((o.options || []).find(x => x.primary) || (o.options || [])[0] || {}).value : undefined;")
    return p

def boot(p, wait=1500):
    p.goto(URL)
    p.wait_for_function("() => typeof studyStorageMode !== 'undefined' && studyStorageMode !== 'pending'", timeout=8000)
    p.evaluate("() => window.ApexQuotes && ApexQuotes.ready")
    p.wait_for_timeout(wait)

with sync_playwright() as pw:
    b = pw.chromium.launch()

    # =====================================================================
    print("\n=== A. CLEAN LAUNCH ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata", accept_downloads=True)
    page = new_page(ctx); boot(page)
    st = page.evaluate("""() => ({
      mode: studyStorageMode,
      studyMsg: document.getElementById('studyMessage').textContent,
      boot: ApexBoot.failures.map(f => f.name || String(f)),
      quoteSource: ApexQuotes.fileStatus().source,
      quoteCount: ApexQuotes.SHIPPED.length,
      quote: document.getElementById('dailyQuote').textContent.trim(),
      modules: [...document.querySelectorAll('.module-button')].map(b => b.dataset.openPage),
      calendarGone: !document.getElementById('calendarPage') && typeof renderCalendar === 'undefined',
      version: document.querySelector('.version-tag').textContent.trim(),
      appVersion: APEX_APP_VERSION
    })""")
    check("Study log opens IndexedDB (no silent fallback)", st["mode"] == "indexeddb", st["mode"])
    check("No 'Using backup browser storage' message", "backup browser storage" not in st["studyMsg"], st["studyMsg"])
    check("No boot failures", not st["boot"], str(st["boot"]))
    check("No page errors on launch", not page._errs, "; ".join(page._errs[:3]))
    check("Default quotes read from the packaged quotes.txt", st["quoteSource"] == "file" and st["quoteCount"] == 110, f"{st['quoteSource']} / {st['quoteCount']}")
    check("A daily quote is displayed", len(st["quote"]) > 10, st["quote"][:60])
    check("Special Days tile replaces Calendar on Home", "specialdays" in st["modules"] and "calendar" not in st["modules"], ",".join(m for m in st["modules"] if m))
    check("Old calendar page and code removed", st["calendarGone"])
    check("Version shows 5.8", st["version"] == "v5.8" and st["appVersion"] == "5.8", f"{st['version']} / {st['appVersion']}")
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== B. STUDY LOG MIGRATION (5.5 state: records split across two stores) ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    page.goto(f"{BASE}/manifest.webmanifest")   # same origin, app not loaded
    page.evaluate("""() => new Promise((resolve, reject) => {
      const rq = indexedDB.open('APEXDB', 2);
      rq.onupgradeneeded = e => { const db = e.target.result;
        db.createObjectStore('studyRecords', {keyPath:'id', autoIncrement:true});
        db.createObjectStore('kv', {keyPath:'key'}); db.createObjectStore('backups', {keyPath:'id'}); };
      rq.onsuccess = e => { const db = e.target.result, tx = db.transaction('studyRecords','readwrite'), s = tx.objectStore('studyRecords');
        s.put({id:1, subject:'Physics', chapter:'Kinematics', minutes:60, date:'2026-10-01', type:'Learning', notes:'', createdAt:'2026-10-01T05:00:00.000Z'});
        s.put({id:2, subject:'Maths', chapter:'Limits', minutes:45, date:'2026-10-02', type:'Revision', notes:'', createdAt:'2026-10-02T05:00:00.000Z'});
        s.put({id:3, subject:'Chemistry', chapter:'Mole concept', minutes:30, date:'2026-10-03', type:'Practice', notes:'', createdAt:'2026-10-03T05:00:00.000Z'});
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
      rq.onerror = () => reject(rq.error);
    })""")
    legacy = [
        {"id": "local-a", "subject": "Maths", "chapter": "Derivatives", "minutes": 90, "date": "2026-11-20", "type": "Learning", "notes": "", "createdAt": "2026-11-20T06:00:00.000Z"},
        {"id": "local-b", "subject": "Physics", "chapter": "Optics", "minutes": 50, "date": "2026-11-21", "type": "Paper Solving", "notes": "", "createdAt": "2026-11-21T06:00:00.000Z"},
        {"id": "local-dup", "subject": "Maths", "chapter": "Limits", "minutes": 45, "date": "2026-10-02", "type": "Revision", "notes": "", "createdAt": "2026-10-02T05:00:00.000Z"},
        {"id": "local-bad", "subject": "Maths", "chapter": "No date", "minutes": 20},
    ]
    page.evaluate("l => { localStorage.setItem('apexStudyRecords', JSON.stringify(l)); localStorage.setItem('apexXPState', JSON.stringify({totalXP: 500, awarded: {'study:local-a': 1, 'study:local-b': 1}, seeded: true})); }", legacy)
    boot(page)
    r = page.evaluate("""() => ({ n: studyRecords.length, ids: studyRecords.map(r => String(r.id)).sort(),
        marker: JSON.parse(localStorage.getItem('apexStudyMerge56') || 'null'),
        lsCount: JSON.parse(localStorage.getItem('apexStudyRecords')).length,
        xp: JSON.parse(localStorage.getItem('apexXPState')).totalXP, msg: document.getElementById('studyMessage').textContent })""")
    check("Both stores merged: 3 old + 2 new, duplicate and invalid skipped", r["n"] == 5, f"{r['n']} records: {r['ids']}")
    check("Merged records keep their original ids (XP keys still match)", "local-a" in r["ids"] and "local-b" in r["ids"])
    check("Merge marker written", bool(r["marker"]) and r["marker"]["copied"] == 2, json.dumps(r["marker"]))
    check("localStorage copy left untouched as an archive", r["lsCount"] == 4)
    check("No XP awarded by the merge", r["xp"] == 500, str(r["xp"]))
    check("User is told records were brought back", "brought back" in r["msg"], r["msg"])
    page.reload(); boot(page)
    check("Reload does not duplicate", page.evaluate("() => studyRecords.length") == 5)
    page.evaluate("() => removeStudyRecord('local-a')")
    page.reload(); boot(page)
    n = page.evaluate("() => studyRecords.length")
    check("A deleted merged record stays deleted (not resurrected from the archive)", n == 4, str(n))
    check("No page errors during migration", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== C. PAPER SOLVING + SUBJECT COMPARISON ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx); boot(page)
    page.evaluate("""async () => {
      const add = (subject, type, minutes) => saveStudyRecord({subject, chapter:'x', minutes, date: localDateKey(), type, notes:'', createdAt: new Date().toISOString()});
      await add('Maths', 'Learning', 600);
      await add('Maths', 'Paper Solving', 420);
      await add('Physics', 'Paper Solving', 60);
      await add('Chemistry', 'Test', 120);
      renderAnalytics();
    }""")
    c = page.evaluate("""() => {
      const rows = [...document.querySelectorAll('#subjectChart .chart-row')].map(r => ({
        name: r.querySelector('.chart-name').textContent, value: r.querySelector('.chart-value').textContent,
        width: parseFloat(r.querySelector('.chart-fill').style.width), foot: !!r.closest('.chart-foot') }));
      return { rows, total: document.getElementById('totalStudyTime').textContent,
               testCard: !!document.getElementById('testTime'),
               statLabels: [...document.querySelectorAll('#studyPage .stat-card p')].map(p => p.textContent.trim()),
               last: document.querySelector('#subjectChart').lastElementChild.className,
               dist: [...document.querySelectorAll('#distributionChart .legend-name')].map(n => n.textContent) };
    }""")
    rows = {x["name"]: x for x in c["rows"]}
    check("Maths bar includes its paper solving (10h + 7h = 17h)", rows.get("Maths", {}).get("value") == "17h 0m", str(rows.get("Maths")))
    check("Physics bar includes its paper solving (1h)", rows.get("Physics", {}).get("value") == "1h 0m")
    check("Paper Solving bar totals all paper solving (8h)", rows.get("Paper Solving", {}).get("value") == "8h 0m", str(rows.get("Paper Solving")))
    check("Total study time counts paper solving once (18h, tests excluded)", c["total"] == "18h 0m", c["total"])
    check("TESTS bar removed from Subject Comparison", not any(k.upper() == "TESTS" for k in rows))
    check("Paper Solving bar is the bottom element of the chart", c["last"] == "chart-foot" and c["rows"][-1]["name"] == "Paper Solving" and c["rows"][-1]["foot"])
    check("Paper Solving bar on the same scale as subjects", abs(rows["Paper Solving"]["width"] - 480 / 1020 * 100) < 0.01, f"{rows['Paper Solving']['width']:.2f}%")
    check("Time in Tests card removed from the Study page", not c["testCard"] and not any("TESTS" in l.upper() for l in c["statLabels"]), str(c["statLabels"]))
    check("Study Distribution chart unchanged (still lists TESTS)", any(x.upper() == "TESTS" for x in c["dist"]), str(c["dist"]))
    page.evaluate("() => apexOpenPage('tests')"); page.wait_for_timeout(300)
    tt = page.evaluate("() => [...document.querySelectorAll('#testsRoot .stat-card')].map(c => c.textContent.replace(/\\s+/g,' ').trim()).find(t => t.toUpperCase().includes('TIME IN TESTS'))")
    check("Test Analytics page still shows Time in Tests (marks section kept)", tt is not None and "2h 0m" in tt, str(tt))

    # Edit a record through the UI
    page.evaluate("() => apexOpenPage('study')"); page.wait_for_timeout(200)
    target = page.evaluate("() => { const r = studyRecords.find(r => r.type === 'Learning' && r.subject === 'Maths'); return r.id; }")
    page.evaluate("() => { const b = [...document.querySelectorAll('#studyRecords .record-row')].find(r => r.textContent.includes('Learning')).querySelector('.record-edit'); b.click(); }")
    page.wait_for_timeout(150)
    page.evaluate("""() => { const f = document.querySelector('.study-edit'); const sels = f.querySelectorAll('select');
       sels[1].value = 'Paper Solving'; f.querySelector('input[type=number]').value = '300';
       [...f.querySelectorAll('button')].find(b => b.textContent === 'Save changes').click(); }""")
    page.wait_for_timeout(400)
    page.reload(); boot(page)
    e = page.evaluate(f"() => studyRecords.find(r => String(r.id) === String({json.dumps(target)}))")
    check("Edited record saved with the same id", e is not None and e["type"] == "Paper Solving" and e["minutes"] == 300, json.dumps(e)[:120])
    pv = page.evaluate("() => [...document.querySelectorAll('#subjectChart .chart-row')].find(r => r.textContent.includes('Paper Solving')).querySelector('.chart-value').textContent")
    check("Paper Solving bar follows the edit (8h + 5h = 13h)", pv == "13h 0m", pv)
    check("Historical record shows 'Paper Solving' type in the list", page.evaluate("() => document.getElementById('studyRecords').textContent.includes('Paper Solving')"))
    check("Paper Solving is still an option in the Study Type list", page.evaluate("() => [...document.getElementById('studyType').options].some(o => o.value === 'Paper Solving')"))
    check("No page errors (study)", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== D. FOOTBALL MAIN POSITION ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    page.goto(f"{BASE}/manifest.webmanifest")
    recs = [
        {"id": "f1", "kind": "football", "session": "Match", "position": "Central Mid", "date": "2026-11-01", "minutes": 100, "rating": 10, "createdAt": "2026-11-01T10:00:00Z"},
        {"id": "f2", "kind": "football", "session": "Match", "position": "Defensive Mid", "date": "2026-11-02", "minutes": 150, "rating": 3, "createdAt": "2026-11-02T10:00:00Z"},
        {"id": "f3", "kind": "football", "session": "Training", "position": "Defensive Mid", "date": "2026-11-03", "minutes": 100, "rating": 4, "createdAt": "2026-11-03T10:00:00Z"},
        {"id": "f4", "kind": "football", "session": "Match", "position": "Centre Back", "date": "2026-11-04", "minutes": 80, "rating": 10, "createdAt": "2026-11-04T10:00:00Z"},
        {"id": "f5", "kind": "football", "session": "Match", "position": "Centre Back", "date": "2026-11-05", "minutes": 80, "rating": 10, "createdAt": "2026-11-05T10:00:00Z"},
        {"id": "f6", "kind": "football", "session": "Match", "position": "Centre Back", "date": "2026-11-06", "minutes": 80, "rating": 10, "createdAt": "2026-11-06T10:00:00Z"},
        {"id": "f7", "kind": "football", "session": "Match", "position": "", "date": "2026-11-07", "minutes": 500, "rating": 0, "createdAt": "2026-11-07T10:00:00Z"},
    ]
    page.evaluate("r => localStorage.setItem('apexFitnessRecords', JSON.stringify(r))", recs)
    boot(page)
    def main_pos():
        page.evaluate("() => { apexOpenPage('fitness'); fitTab = 'football'; renderFitness(); }")
        page.wait_for_timeout(100)
        return page.evaluate("() => [...document.querySelectorAll('#fitnessPage .stat-card')].find(c => c.textContent.toUpperCase().includes('MAIN POSITION')).querySelector('strong').textContent")
    mp = main_pos()
    check("Most minutes wins: CDM 250 > CB 240 > CM 100 (CB has most sessions and top ratings)", mp == "Defensive Mid", mp)
    check("Sessions without a position are not counted as a position", page.evaluate("() => footballMainPosition(fit).ranked.every(([p]) => p)"))
    page.evaluate("() => { fit = fit.filter(r => r.id !== 'f3'); saveFit(); }")
    mp = main_pos()
    check("Deleting a record updates the main position (CB 240 > CDM 150)", mp == "Centre Back", mp)
    page.evaluate("() => { fit.push({id:'f8', kind:'football', session:'Match', position:'Defensive Mid', date:'2026-11-08', minutes:90, rating:1, createdAt:'2026-11-08T10:00:00Z'}); saveFit(); }")
    mp = main_pos()
    check("Tie (240 v 240): the position played most recently wins", mp == "Defensive Mid", mp)
    page.evaluate("() => { const r = fit.find(r => r.id === 'f8'); r.minutes = 60; saveFit(); }")
    mp = main_pos()
    check("Editing minutes updates the main position", mp == "Centre Back", mp)
    page.reload(); boot(page)
    check("Survives a reload", main_pos() == "Centre Back")
    check("Minutes-by-position breakdown shown", page.evaluate("() => document.querySelectorAll('.fb-minutes .chart-row').length") == 3)
    check("No page errors (football)", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== E. SPECIAL DAYS ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    page.goto(f"{BASE}/manifest.webmanifest")
    old_events = [
        {"id": "event-1", "title": "Physics tuition", "date": "2026-12-20", "start": "18:00", "end": "19:30", "category": "class", "notes": "Room 4", "createdAt": "2026-11-01T00:00:00Z"},
        {"id": "event-2", "title": "Board exam: Maths", "date": "2027-03-02", "start": "10:00", "category": "exam", "notes": "", "createdAt": "2026-11-01T00:00:00Z"},
    ]
    page.evaluate("e => localStorage.setItem('apexEvents', JSON.stringify(e))", old_events)
    boot(page)
    s = page.evaluate("""() => ({ list: ApexSpecialDays.list(), events: JSON.parse(localStorage.getItem('apexEvents')),
        meta: JSON.parse(localStorage.getItem('apexSpecialDaysMeta')) })""")
    ids = sorted(i["id"] for i in s["list"])
    check("Old planner events copied into Special Days", ids == ["sd-cal-event-1", "sd-cal-event-2"], str(ids))
    check("Exam category carried over", any(i["id"] == "sd-cal-event-2" and i["category"] == "exam" for i in s["list"]))
    check("apexEvents left exactly as it was", s["events"] == old_events)
    page.reload(); boot(page)
    check("Copy is not repeated on the next launch", len(page.evaluate("() => ApexSpecialDays.list()")) == 2)

    D = "ApexSpecialDays.daysUntil"
    calc = page.evaluate(f"""() => ({{
      birthdayNext: {D}({{date:'2008-12-12', repeat:'yearly'}}, '2026-12-10'),
      birthdayToday: {D}({{date:'2008-12-10', repeat:'yearly'}}, '2026-12-10'),
      birthdayPassed: {D}({{date:'2008-12-09', repeat:'yearly'}}, '2026-12-10'),
      leap: {D}({{date:'2008-02-29', repeat:'yearly'}}, '2027-01-01'),
      leapInLeapYear: {D}({{date:'2008-02-29', repeat:'yearly'}}, '2028-01-01'),
      onceFuture: {D}({{date:'2027-03-02', repeat:'once'}}, '2026-12-10'),
      oncePast: {D}({{date:'2026-12-01', repeat:'once'}}, '2026-12-10'),
      acrossYear: {D}({{date:'2027-01-01', repeat:'once'}}, '2026-12-31'),
      turns: ApexSpecialDays.nextOccurrence({{date:'2008-12-12', repeat:'yearly'}}, '2026-12-10').years,
      invalid: ApexSpecialDays.parseKey('2026-02-30')
    }})""")
    check("Days remaining, yearly, later this year (2 days)", calc["birthdayNext"] == 2)
    check("Yearly event today counts as 0 days", calc["birthdayToday"] == 0)
    check("Yearly event already passed rolls to next year (364 days)", calc["birthdayPassed"] == 364, str(calc["birthdayPassed"]))
    check("29 February falls on 28 February in a non-leap year", calc["leap"] == 58, str(calc["leap"]))
    check("29 February kept in a leap year", calc["leapInLeapYear"] == 59, str(calc["leapInLeapYear"]))
    check("One-off future date (82 days)", calc["onceFuture"] == 82, str(calc["onceFuture"]))
    check("One-off past date is negative", calc["oncePast"] == -9)
    check("Countdown across the new year", calc["acrossYear"] == 1)
    check("Birthday milestone (turns 18)", calc["turns"] == 18)
    check("Impossible date rejected", calc["invalid"] is None)

    # Create / edit / delete through the form
    page.evaluate("() => apexOpenPage('specialdays')"); page.wait_for_timeout(150)
    page.fill("#sdTitle", "Aarav’s birthday"); page.fill("#sdDate", "2009-12-25")
    page.select_option("#sdCategory", "birthday")
    page.fill("#sdDescription", "Get the cake")
    page.click("#sdSave"); page.wait_for_timeout(200)
    created = page.evaluate("() => ApexSpecialDays.list().find(i => i.title === 'Aarav’s birthday')")
    check("Created through the form, yearly by default for birthdays", created and created["repeat"] == "yearly" and created["description"] == "Get the cake", json.dumps(created))
    page.evaluate("() => { const row = [...document.querySelectorAll('#sdList .sd-row')].find(r => r.textContent.includes('Aarav')); [...row.querySelectorAll('button')].find(b => b.textContent === 'Edit').click(); }")
    page.fill("#sdTitle", "Aarav’s 17th"); page.click("#sdSave"); page.wait_for_timeout(200)
    check("Edited", page.evaluate("() => ApexSpecialDays.list().some(i => i.title === 'Aarav’s 17th') && !ApexSpecialDays.list().some(i => i.title === 'Aarav’s birthday')"))
    page.fill("#sdTitle", ""); page.click("#sdSave"); page.wait_for_timeout(100)
    check("Empty title refused with a message", "title" in page.text_content("#sdMsg").lower(), page.text_content("#sdMsg"))
    page.reload(); boot(page)
    check("Persists after reload", page.evaluate("() => ApexSpecialDays.list().some(i => i.title === 'Aarav’s 17th')"))
    page.evaluate("() => apexOpenPage('specialdays')"); page.wait_for_timeout(150)
    sorted_ok = page.evaluate("() => { const u = ApexSpecialDays.upcoming(); return u.every((x, i) => i === 0 || u[i-1].days <= x.days); }")
    check("Upcoming list sorted soonest first", sorted_ok)
    check("Hero shows the next special day", page.evaluate("() => document.getElementById('sdHero').textContent.includes('Next up')"))
    home = page.evaluate("() => document.getElementById('homeNext').textContent")
    check("Home shows the next special day", len(home) > 3, home)
    page.evaluate("() => { const row = [...document.querySelectorAll('#sdList .sd-row')].find(r => r.textContent.includes('Aarav')); [...row.querySelectorAll('button')].find(b => b.textContent === 'Delete').click(); }")
    page.wait_for_timeout(150)
    check("Deleted", not page.evaluate("() => ApexSpecialDays.list().some(i => i.title.startsWith('Aarav'))"))
    check("No page errors (special days)", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== F. QUOTES ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    page.goto(f"{BASE}/manifest.webmanifest")
    page.evaluate("() => localStorage.setItem('apexQuoteLibrary', JSON.stringify(['Old string quote from 5.0', {text:'Old object quote', author:'Me'}]))")
    boot(page)
    q = page.evaluate("() => ({ personal: ApexQuotes.loadPersonal(), total: ApexQuotes.list().length })")
    check("Quotes imported in 5.0–5.5 are kept", [p["text"] for p in q["personal"]] == ["Old string quote from 5.0", "Old object quote"])
    check("They are given stable ids without changing content", all(p.get("id") for p in q["personal"]))
    check("Defaults + yours listed together", q["total"] == 112, str(q["total"]))
    page.evaluate("() => apexOpenPage('settings')"); page.wait_for_timeout(200)
    check("Quotes section is in Settings", page.evaluate("() => !!document.querySelector('#settingsRoot #settingsQuotes')"))
    check("Quotes section no longer on the Progression page", page.evaluate("() => { apexOpenPage('progression'); return !document.querySelector('#xpRoot #settingsQuotes') && ![...document.querySelectorAll('#xpRoot h3')].some(h => h.textContent.toUpperCase().includes('QUOTE')); }"))
    page.evaluate("() => apexOpenPage('settings')"); page.wait_for_timeout(150)
    page.fill("#quoteAddText", "Small steps, every day."); page.fill("#quoteAddAuthor", "Me")
    page.click("#settingsQuotes .quote-add button"); page.wait_for_timeout(150)
    check("Add a quote", page.evaluate("() => ApexQuotes.loadPersonal().some(q => q.text === 'Small steps, every day.')"))
    page.fill("#quoteAddText", "small steps every day"); page.click("#settingsQuotes .quote-add button"); page.wait_for_timeout(100)
    check("Duplicate refused", "already" in page.text_content("#apexQuoteMsg"), page.text_content("#apexQuoteMsg"))
    r = page.evaluate("""() => { const d = ApexQuotes.list().find(q => q.text === 'Discipline equals freedom.');
        const e = ApexQuotes.update(d.id, 'Discipline equals freedom, always.', 'Jocko Willink');
        const del = ApexQuotes.list().find(q => q.text.startsWith('We suffer more often'));
        const r2 = ApexQuotes.remove(del.id); return { e, r2, id: d.id }; }""")
    check("Edit a default quote", r["e"]["ok"])
    check("Delete a default quote", r["r2"]["ok"])
    page.reload(); boot(page)
    after = page.evaluate("() => ({ list: ApexQuotes.list(), stats: ApexQuotes.stats() })")
    texts = [x["text"] for x in after["list"]]
    check("Edits persist after restart", "Discipline equals freedom, always." in texts and "Discipline equals freedom." not in texts)
    check("Deletions persist after restart", not any(t.startswith("We suffer more often") for t in texts))
    check("Your quotes persist after restart", "Small steps, every day." in texts)
    rd = page.evaluate("() => ApexQuotes.restoreDefaults()")
    texts = page.evaluate("() => ApexQuotes.list().map(q => q.text)")
    check("Restore defaults brings back removed and edited defaults", rd["restored"] == 1 and rd["reverted"] == 1 and "Discipline equals freedom." in texts and any(t.startswith("We suffer more often") for t in texts))
    check("Restore defaults keeps your own quotes", "Small steps, every day." in texts and "Old object quote" in texts)
    check("No page errors (quotes)", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # quotes.txt unreachable after a previous good read. The service worker is
    # blocked so this exercises APEX's own fallback (with the worker running,
    # its offline cache serves the file, which is also fine).
    ctx = b.new_context(timezone_id="Asia/Kolkata", service_workers="block")
    page = new_page(ctx); boot(page)
    check("Offline service worker also keeps quotes.txt (separate check)", "./quotes.txt" in (SRC / "sw.js").read_text())
    page.close()
    page = new_page(ctx)
    page.route("**/quotes.txt", lambda route: route.abort())
    boot(page)
    fs = page.evaluate("() => ApexQuotes.fileStatus()")
    check("quotes.txt missing → last good copy used", fs["source"] == "cache" and page.evaluate("() => ApexQuotes.SHIPPED.length") == 110, json.dumps(fs))
    check("Home card still shows a quote", len(page.text_content("#dailyQuote").strip()) > 10)
    page.close(); ctx.close()

    # First launch with no cache and no file
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    page.route("**/quotes.txt", lambda route: route.fulfill(status=404, body="not found"))
    boot(page)
    fs = page.evaluate("() => ApexQuotes.fileStatus()")
    check("No file and no cache → built-in emergency set, no crash", fs["source"] == "emergency" and len(page.text_content("#dailyQuote").strip()) > 10 and not page._errs, json.dumps(fs))
    page.close(); ctx.close()

    # Malformed file
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx)
    bad = "# header\nGood one | Someone\n\n" + ("x" * 900) + "\n|only an author\nAnother good line\nNo author but | " + ("y" * 200) + "\n"
    page.route("**/quotes.txt", lambda route: route.fulfill(status=200, body=bad, headers={"content-type": "text/plain; charset=utf-8"}))
    boot(page)
    fs = page.evaluate("() => ({ s: ApexQuotes.fileStatus(), list: ApexQuotes.SHIPPED.map(q => q.text) })")
    check("Malformed lines skipped, good lines used", fs["list"] == ["Good one", "Another good line"] and fs["s"]["rejected"] == 3, json.dumps(fs)[:160])
    check("No page errors with a malformed file", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== G. FINANCE EXPORT ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata", accept_downloads=True)
    page = new_page(ctx)
    page.goto(f"{BASE}/manifest.webmanifest")
    txs = [
        {"id": "fx-1", "kind": "in", "amount": 1500, "category": "Pocket money", "note": "", "date": "2026-11-01", "createdAt": "2026-11-01T04:00:00Z"},
        {"id": "fx-2", "kind": "out", "amount": 120.5, "category": "Food & snacks", "note": "Vada pav, chai \"special\"", "date": "2026-11-02", "createdAt": "2026-11-02T04:00:00Z"},
        {"id": "fx-3", "kind": "out", "amount": 40, "category": "Travel", "note": "=HYPERLINK(\"x\")", "date": "2026-11-03", "createdAt": "2026-11-03T04:00:00Z"},
        {"id": "fx-4", "kind": "out", "amount": 999.99, "category": "Books & stationery", "note": "Line one\nline two — ₹ हिंदी", "date": "2026-10-28", "createdAt": "2026-10-28T04:00:00Z"},
    ]
    page.evaluate("t => { localStorage.setItem('apexFinanceTx', JSON.stringify(t)); localStorage.setItem('apexFinanceSettings', JSON.stringify({opening: 200})); }", txs)
    boot(page)
    page.evaluate("() => apexOpenPage('finance')"); page.wait_for_timeout(200)
    external = []
    page.on("request", lambda req: external.append(req.url) if not req.url.startswith(BASE) and not req.url.startswith("blob:") and not req.url.startswith("data:") else None)
    with page.expect_download() as dl:
        page.click("#fnExportJson")
    d = dl.value; jtext = pathlib.Path(d.path()).read_text("utf-8"); doc = json.loads(jtext)
    check("JSON export downloads locally", d.suggested_filename.startswith("apex-finance-") and d.suggested_filename.endswith(".json"), d.suggested_filename)
    check("JSON has format marker and schema version", doc["format"] == "apex-finance" and doc["schemaVersion"] == 1)
    check("JSON keeps every entry with dates, categories, amounts", len(doc["transactions"]) == 4 and {t["id"] for t in doc["transactions"]} == {"fx-1", "fx-2", "fx-3", "fx-4"} and any(t["amount"] == 120.5 and t["category"] == "Food & snacks" and t["date"] == "2026-11-02" for t in doc["transactions"]))
    check("JSON keeps the opening balance and a correct balance", doc["settings"]["opening"] == 200 and doc["summary"]["balance"] == round(200 + 1500 - 120.5 - 40 - 999.99, 2), str(doc["summary"]))
    check("JSON entries sorted by date", [t["date"] for t in doc["transactions"]] == sorted(t["date"] for t in doc["transactions"]))
    v = page.evaluate("j => ApexFinance.validateFinanceExport(JSON.parse(j))", jtext)
    check("Exported JSON passes validation", v["ok"] and not v["warnings"], json.dumps(v))
    tampered = json.loads(jtext); tampered["transactions"][0]["amount"] = -5
    v2 = page.evaluate("d => ApexFinance.validateFinanceExport(d)", tampered)
    check("A damaged file is rejected by the validator", not v2["ok"], "; ".join(v2["problems"][:2]))
    edited = json.loads(jtext); edited["transactions"][1]["note"] = "changed"
    v3 = page.evaluate("d => ApexFinance.validateFinanceExport(d)", edited)
    check("A hand-edited file is flagged by the integrity check", v3["ok"] and any("Integrity" in w for w in v3["warnings"]))
    newer = json.loads(jtext); newer["schemaVersion"] = 99
    check("A file from a newer APEX is refused", not page.evaluate("d => ApexFinance.validateFinanceExport(d).ok", newer))

    with page.expect_download() as dl:
        page.click("#fnExportCsv")
    d = dl.value; raw = pathlib.Path(d.path()).read_bytes()
    check("CSV downloads locally", d.suggested_filename.endswith(".csv"), d.suggested_filename)
    check("CSV starts with a UTF-8 BOM (Excel reads ₹ and Hindi)", raw.startswith(b"\xef\xbb\xbf"))
    text = raw.decode("utf-8-sig")
    check("CSV uses CRLF line endings", "\r\n" in text)
    rows = list(csv.reader(io.StringIO(text, newline="")))
    check("CSV headers", rows[0] == ["Date", "Type", "Category", "Amount", "Signed amount", "Note"], str(rows[0]))
    body = rows[1:]
    check("One row per entry, oldest first", len(body) == 4 and [r[0] for r in body] == ["2026-10-28", "2026-11-01", "2026-11-02", "2026-11-03"])
    r2 = next(r for r in body if r[0] == "2026-11-02")
    check("Amounts are plain numbers with two decimals", r2[3] == "120.50" and r2[4] == "-120.50", str(r2))
    check("Negative signed amounts stay numbers (not escaped)", all(not r[4].startswith("'") for r in body))
    check("Commas and quotes in notes survive", r2[5] == 'Vada pav, chai "special"', r2[5])
    check("Line breaks and Unicode in notes survive", next(r for r in body if r[0] == "2026-10-28")[5] == "Line one\nline two — ₹ हिंदी")
    check("Formula-like notes are neutralised", next(r for r in body if r[0] == "2026-11-03")[5].startswith("'="))
    check("Type column is readable", {r[1] for r in body} == {"Money in", "Money out"})
    check("Exports made no network requests (nothing uploaded)", not external, str(external[:3]))
    check("No page errors (finance)", not page._errs, "; ".join(page._errs[:3]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== H. BACKUP INCLUDES 5.6 DATA ===")
    ctx = b.new_context(timezone_id="Asia/Kolkata")
    page = new_page(ctx); boot(page)
    page.evaluate("() => { localStorage.setItem('apexSpecialDays', JSON.stringify([{id:'sd-x', title:'T', date:'2027-01-05', category:'exam', repeat:'once', description:''}])); ApexQuotes.add('Backup me', ''); }")
    bk = page.evaluate("() => { const b = apexBuildBackup(); const v = apexValidateBackup(JSON.parse(JSON.stringify(b))); return { keys: Object.keys(b.localStorage), ok: v.ok, problems: v.problems, sd: v.counts.specialDays }; }")
    check("Backup contains Special Days, quote edits and the study merge marker", all(k in bk["keys"] for k in ["apexSpecialDays", "apexQuoteLibrary", "apexStudyMerge56"]), str([k for k in bk["keys"] if "Special" in k or "Merge" in k]))
    check("Backup validates and counts special days", bk["ok"] and bk["sd"] == 1, str(bk["problems"]))
    page.close(); ctx.close()

    # =====================================================================
    print("\n=== I. EVERY PAGE STILL OPENS (desktop and phone width) ===")
    for label, vp in [("desktop", {"width": 1440, "height": 900}), ("phone", {"width": 390, "height": 844})]:
        ctx = b.new_context(timezone_id="Asia/Kolkata", viewport=vp)
        page = new_page(ctx); boot(page)
        pages = page.evaluate("() => [...document.querySelectorAll('[data-page-section]')].map(p => p.dataset.pageSection)")
        overflow = []
        for name in pages:
            page.evaluate(f"() => apexOpenPage('{name}')"); page.wait_for_timeout(120)
            w = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
            if w > 2: overflow.append(f"{name}+{w}px")
        check(f"[{label}] all {len(pages)} pages open without errors", not page._errs, "; ".join(page._errs[:3]))
        check(f"[{label}] no page scrolls sideways", not overflow, ", ".join(overflow))
        if label == "phone":
            for name in ["specialdays", "settings", "study", "finance"]:
                page.evaluate(f"() => apexOpenPage('{name}')"); page.wait_for_timeout(250)
                page.screenshot(path=f"/tmp/apex56-{name}-phone.png", full_page=True)
        else:
            for name in ["specialdays", "settings", "study"]:
                page.evaluate(f"() => apexOpenPage('{name}')"); page.wait_for_timeout(250)
                page.screenshot(path=f"/tmp/apex56-{name}-desktop.png", full_page=True)
        page.close(); ctx.close()

    b.close()

server.shutdown()
passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
