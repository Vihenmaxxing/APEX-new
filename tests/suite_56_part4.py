"""APEX 5.6 — Part 4 (design and navigation) verification suite.
Headless Chromium, timezone Asia/Kolkata, desktop 1440 px and phone 390 px.

    python3 tests/suite_56_part4.py
"""
import functools, pathlib, re, sys, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright

SRC = pathlib.Path(__file__).resolve().parent.parent / "src"
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = ThreadingHTTPServer(("localhost", 0), functools.partial(Quiet, directory=str(SRC)))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://localhost:{server.server_address[1]}/index.html"

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

PAGES = ["home", "study", "tasks", "habits", "fitness", "tests", "finance", "specialdays", "pyq", "rewards", "progression", "settings"]
ACRONYMS = {"XP", "SAP", "PYQ", "PYQS", "OCR", "AI", "ML", "PDF", "CSV", "JSON", "ID", "APEX", "UI", "BI", "F11", "OK",
            "JEE", "MHT", "CET", "NEET", "TXT", "AM", "PM", "IST", "UTC", "RPO", "RTO", "MFA", "SSO", "OR", "MERGE", "REPLACE",
            "TLS", "AES", "EXP", "KM", "PB", "BMI", "HTTP", "URL", "VS", "INR",
            "CLOUD", "SETUP"}   # the last two: the file name docs/CLOUD-SETUP.md
# Visible text in capitals: two or more capitalised words, or one long capitalised word, outside the
# logo, page titles and acronyms.
CAPS_SCAN = """(acr) => {
  const skip = el => el.closest('header h1, .page-heading h2, .home-intro h2, .apex-nav-brand, svg, script, style, [hidden]');
  const out = [];
  const walk = document.createTreeWalker(document.querySelector('.page-view.active-page') || document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode, t = n.textContent.trim();
    if (!t || !n.parentElement || skip(n.parentElement)) continue;
    const cs = getComputedStyle(n.parentElement);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const shown = cs.textTransform === 'uppercase' ? t.toUpperCase() : t;
    const words = (shown.match(/\\b[A-Z][A-Z]{2,}\\b/g) || []).filter(w => !acr.includes(w));
    if (words.length >= 2 || words.some(w => w.length >= 6)) out.push(shown.slice(0, 60));
  }
  return [...new Set(out)];
}"""

SEED = """() => {
  const tx = [], fit = [], ts = [];
  for (let i = 0; i < 40; i++) { const d = new Date(); d.setDate(d.getDate() - i); const k = d.toISOString().slice(0,10);
    tx.push({id:'t'+i, kind: i % 5 ? 'out' : 'in', amount: 20 + i * 7, category: ['Food & snacks','Travel','Books & stationery','Pocket money','Entertainment and subscriptions'][i % 5], note:'A fairly long note about this purchase ' + i, date:k, createdAt:d.toISOString()});
    fit.push({id:'f'+i, kind: ['strength','endurance','football','other','rest'][i % 5], exercise:'Bulgarian split squats', activity:'Running', distance: 5 + i % 3, minutes: 30 + i, sets:[10,8], totalReps: 18, position:'Defensive Mid', session:'Match', rating: 7, sport:'Badminton', date:k, createdAt:d.toISOString()});
    ts.push({id:'s'+i, subject: ['Physics','Chemistry','Mathematics'][i % 3], name:'Unit test number ' + i, date:k, obtained: 30 + i % 40, total: 80, createdAt: d.toISOString()}); }
  localStorage.setItem('apexFinanceTx', JSON.stringify(tx)); localStorage.setItem('apexFitnessRecords', JSON.stringify(fit)); localStorage.setItem('apexTestScores', JSON.stringify(ts));
  localStorage.setItem('apexSpecialDays', JSON.stringify([{id:'a', title:'A very long special day title that goes on', date:'2027-01-05', category:'exam', repeat:'once', description:'Some description text'}]));
}"""

def lum(rgb):
    def ch(c):
        c = c / 255; return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = rgb; return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
def contrast(a, b):
    la, lb = sorted([lum(a), lum(b)], reverse=True); return (la + 0.05) / (lb + 0.05)

with sync_playwright() as pw:
    br = pw.chromium.launch()

    # ===================================================================
    print("\n=== 1. TYPE AND CAPITALS (desktop) ===")
    ctx = br.new_context(viewport={"width": 1440, "height": 900}, timezone_id="Asia/Kolkata", service_workers="block")
    p = ctx.new_page(); errs = []; p.on("pageerror", lambda e: errs.append(str(e)[:120]))
    p.goto(URL); p.wait_for_timeout(1500)
    sheets = p.evaluate("() => [...document.styleSheets].map(s => (s.href || '').split('/').pop())")
    check("The design layer loads last, over the older stylesheets (5.8: design.css, design-57.css, then design-58.css)", sheets and sheets[-3:] == ["design.css", "design-57.css", "design-58.css"], str(sheets))
    fam = p.evaluate("() => [getComputedStyle(document.querySelector('.module-button strong')).fontFamily, getComputedStyle(document.querySelector('#studyPage button, button')).fontFamily]")
    check("Labels and buttons use the system font", all("-apple-system" in f or "system-ui" in f for f in fam), fam[0][:60])
    check("The APEX logo keeps its capitals", p.evaluate("() => document.querySelector('header h1').textContent.trim()") == "APEX")
    leftovers = {}
    for name in PAGES:
        p.evaluate(f"() => apexOpenPage('{name}')"); p.wait_for_timeout(250)
        if name == "fitness":
            for tab in ["overview", "strength", "endurance", "football", "other", "advanced"]:
                p.evaluate(f"() => {{ fitTab = '{tab}'; renderFitness(); }}"); p.wait_for_timeout(80)
                found = p.evaluate(CAPS_SCAN, sorted(ACRONYMS))
                if found: leftovers[f"fitness/{tab}"] = found
            continue
        found = p.evaluate(CAPS_SCAN, sorted(ACRONYMS))
        if found: leftovers[name] = found
        title_tt = p.evaluate("() => { const t = document.querySelector('.page-view.active-page .page-heading h2, .page-view.active-page .home-intro h2'); return t ? getComputedStyle(t).textTransform : 'uppercase'; }")
        if title_tt != "uppercase": leftovers[name + " (title)"] = ["page title is not in capitals"]
    check("No capitalised labels outside the logo and page titles, on all 12 pages and 6 fitness tabs", not leftovers, str(leftovers)[:300])
    uc = p.evaluate("""() => [...document.querySelectorAll('body *')].filter(el => getComputedStyle(el).textTransform === 'uppercase'
         && el.textContent.trim() && !el.closest('.page-heading, .home-intro, header h1')).map(el => el.className || el.tagName).slice(0, 5)""")
    check("Only page titles are styled in capitals", not uc, str(uc))
    check("No page errors (desktop)", not errs, "; ".join(errs[:2]))

    # ===================================================================
    print("\n=== 2. SIDEBAR (desktop) ===")
    p.evaluate("() => apexOpenPage('home')"); p.wait_for_timeout(200)
    nav = p.evaluate("() => { const n = document.getElementById('apexNav'), r = n.getBoundingClientRect(); return {pos: getComputedStyle(n).position, x: r.x, w: r.width, h: r.height, items: n.querySelectorAll('.apex-nav-item[data-nav]').length, more: getComputedStyle(document.getElementById('apexNavMore')).display}; }")
    check("Sidebar on the left, full height, all 16 sections (5.8: Tasks removed; Targets and Goals added)", nav["pos"] == "fixed" and nav["x"] == 0 and nav["h"] >= 890 and nav["items"] == 16 and nav["more"] == "none", str(nav))
    main_x = p.evaluate("() => document.querySelector('main').getBoundingClientRect().x")
    check("Content starts to the right of the sidebar", main_x >= nav["w"], f"main at {main_x:.0f}px, sidebar {nav['w']:.0f}px")
    p.click("#apexNav .apex-nav-item[data-nav=finance]"); p.wait_for_timeout(300)
    check("A sidebar item opens its page and is marked current", p.evaluate("() => document.querySelector('.page-view.active-page').dataset.pageSection === 'finance' && document.querySelector('#apexNav [data-nav=finance]').getAttribute('aria-current') === 'page' && document.querySelectorAll('#apexNav [data-nav][aria-current=page]').length === 1"))
    p.click("#financePage [data-go-home]"); p.wait_for_timeout(200)
    check("The ← Home link moves the marker back to Home", p.evaluate("() => document.querySelector('#apexNav [data-nav=home]').getAttribute('aria-current') === 'page'"))
    p.click(".module-button[data-open-page=study]"); p.wait_for_timeout(200)
    check("Home tiles still open pages, and the sidebar follows", p.evaluate("() => document.querySelector('#apexNav [data-nav=study]').getAttribute('aria-current') === 'page'"))

    # ===================================================================
    print("\n=== 3. SETTINGS ===")
    p.evaluate("() => apexOpenPage('settings')"); p.wait_for_timeout(400)
    groups = p.evaluate("() => [...document.querySelectorAll('.settings-group > h2')].map(h => h.textContent)")
    check("Settings has seven sections in order (Alarm added in Part 5)", groups == ["Account & sync", "Appearance", "Rewards", "Quotes", "Alarm", "Data & backups", "About"], str(groups))
    where = p.evaluate("""() => ({acct: document.getElementById('settingsAccount').closest('.settings-group').id, theme: document.getElementById('settingsTheme').closest('.settings-group').id,
        style: document.getElementById('settingsRewards').closest('.settings-group').id, quotes: document.getElementById('settingsQuotes').closest('.settings-group').id,
        data: document.getElementById('settingsData').closest('.settings-group').id})""")
    check("Each card is in its section", where == {"acct": "set-account", "theme": "set-appearance", "style": "set-appearance", "quotes": "set-quotes", "data": "set-data"}, str(where))
    p.evaluate("() => { renderSettings(); renderSettings(); renderQuoteSettings(); }"); p.wait_for_timeout(200)
    counts = p.evaluate("() => ['settingsAccount','settingsTheme','settingsRewards','settingsQuotes','settingsAlarm','settingsData','settingsRewardThemes','settingsAbout'].map(id => document.querySelectorAll('#' + id).length)")
    check("Redrawing Settings never duplicates a card", counts == [1] * 8, str(counts))
    check("A heading that repeats its section title is hidden", p.evaluate("() => getComputedStyle(document.querySelector('#settingsQuotes > h3')).display === 'none'"))
    check("Rewards section lists the 13 reward themes with how to unlock each (5.8 adds 6)", p.evaluate("() => document.querySelectorAll('#settingsRewardThemes .set-theme').length === 13 && document.querySelector('#settingsRewardThemes .set-theme small').textContent.length > 5"))
    p.click("#settingsRewardThemes .set-theme:has-text('Sakura') button:has-text('Preview')"); p.wait_for_timeout(200)
    check("Previewing a theme from Settings changes the look", p.evaluate("() => document.documentElement.dataset.theme") == "sakura")
    check("…and saves nothing", p.evaluate("() => localStorage.getItem('apexTheme')") in (None, "default"))
    p.click("#rwPreview button:has-text('End preview')"); p.wait_for_timeout(150)
    check("Ending the preview restores the theme", p.evaluate("() => !document.documentElement.dataset.theme"))
    about = p.text_content("#settingsAbout")
    check("About shows the version and where APEX is running", "APEX 5.8" in about and "Web app" in about, about[:80])
    p.click(".settings-index-item:has-text('Quotes')"); p.wait_for_timeout(700)
    top = p.evaluate("() => document.getElementById('set-quotes').getBoundingClientRect().top")
    check("The section list jumps to a section", -5 < top < 120, f"top {top:.0f}px")
    check("Manage quotes on Home still lands on Quotes", (p.evaluate("() => apexOpenPage('home')") or True) and (p.click("[data-settings-section=quotes]") or True) and p.wait_for_timeout(700) is None and -5 < p.evaluate("() => document.getElementById('settingsQuotes').getBoundingClientRect().top") < 400)

    # ===================================================================
    print("\n=== 4. FOCUS, MOTION, CONTRAST ===")
    p.evaluate("() => apexOpenPage('home')"); p.wait_for_timeout(200)
    p.keyboard.press("Tab"); p.keyboard.press("Tab")
    fv = p.evaluate("() => { const a = document.activeElement; return {tag: a.tagName, shadow: getComputedStyle(a).boxShadow}; }")
    check("Keyboard focus shows a visible ring", fv["shadow"] not in ("none", "") , str(fv))
    rgb = lambda s: tuple(int(x) for x in re.findall(r"[\d.]+", s)[:3])
    p.evaluate("() => apexOpenPage('study')"); p.wait_for_timeout(200)
    pairs = p.evaluate("""() => { const card = document.querySelector('#studyPage .card'); const bg = getComputedStyle(document.body).backgroundColor;
        const panel = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
        const lab = document.querySelector('#studyPage .study-form label'); const sub = document.querySelector('#studyPage .subtitle');
        return {label: getComputedStyle(lab).color, sub: getComputedStyle(sub).color, panel}; }""")
    panel = tuple(int(pairs["panel"][i:i + 2], 16) for i in (1, 3, 5)) if pairs["panel"].startswith("#") else (17, 24, 39)
    def over(c, bg):
        v = [float(x) for x in re.findall(r"[\d.]+", c)]; a = v[3] if len(v) > 3 else 1
        return tuple(round(v[i] * a + bg[i] * (1 - a)) for i in range(3))
    cl = contrast(over(pairs["label"], panel), panel)
    check("Form labels are readable on cards (contrast at least 4.5:1)", cl >= 4.5, f"{cl:.1f}:1")
    cs = contrast(over(pairs["sub"], (9, 13, 22)), (9, 13, 22))
    check("Secondary text is readable on the page (at least 4.5:1)", cs >= 4.5, f"{cs:.1f}:1")
    ctx.close()

    ctx = br.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce", service_workers="block")
    p = ctx.new_page(); p.goto(URL); p.wait_for_timeout(1000)
    p.evaluate("() => apexOpenPage('study')"); p.wait_for_timeout(100)
    anim = p.evaluate("() => getComputedStyle(document.querySelector('.page-view.active-page')).animationName")
    check("With reduced motion requested, pages don't animate", anim == "none", anim)
    ctx.close()

    # ===================================================================
    print("\n=== 5. PHONE: TAB BAR AND MORE SHEET ===")
    ctx = br.new_context(viewport={"width": 390, "height": 844}, timezone_id="Asia/Kolkata", service_workers="block", has_touch=True, is_mobile=True)
    p = ctx.new_page(); errs = []; p.on("pageerror", lambda e: errs.append(str(e)[:120]))
    p.goto(URL); p.wait_for_timeout(1500)
    tab = p.evaluate("""() => { const n = document.getElementById('apexNav'), r = n.getBoundingClientRect();
        const items = [...n.querySelectorAll('.apex-nav-item')].filter(b => getComputedStyle(b).display !== 'none');
        return {bottom: Math.round(r.bottom), top: Math.round(r.top), labels: items.map(b => b.textContent.trim()), minH: Math.min(...items.map(b => b.getBoundingClientRect().height)), minW: Math.min(...items.map(b => b.getBoundingClientRect().width))}; }""")
    check("Tab bar along the bottom with Home, Study, Fitness, Rewards, More", tab["bottom"] == 844 and tab["labels"] == ["Home", "Study", "Fitness", "Rewards", "More"], str(tab))
    check("Tab buttons are at least 44 px for a thumb", tab["minH"] >= 44 and tab["minW"] >= 44, f"{tab['minW']:.0f}×{tab['minH']:.0f}")
    p.evaluate("() => apexOpenPage('settings')"); p.wait_for_timeout(300)
    p.evaluate("() => window.scrollTo({top: document.body.scrollHeight, behavior: 'instant'})")
    p.wait_for_timeout(300)
    hidden = p.evaluate("() => { const c = [...document.querySelectorAll('#settingsPage .card')].pop().getBoundingClientRect(), n = document.getElementById('apexNav').getBoundingClientRect(); return c.bottom > n.top; }")
    check("The last card on a page is not hidden behind the tab bar", not hidden)
    p.click("#apexNavMore"); p.wait_for_timeout(250)
    sheet = p.evaluate("() => { const s = document.getElementById('apexSheet'); return {open: !s.hidden, items: [...s.querySelectorAll('.apex-nav-item')].map(b => b.textContent.trim())}; }")
    check("More opens a sheet with the other 12 sections (5.8: Targets and Goals, no Tasks)", sheet["open"] and sheet["items"] == ["Targets", "Goals", "Habits", "Tests", "Finance", "Special days", "PYQs", "Progress", "Analytics", "Quotes", "Appearance", "Settings"], str(sheet))
    p.click("#apexSheet .apex-nav-item[data-nav=finance]"); p.wait_for_timeout(300)
    st = p.evaluate("() => ({page: document.querySelector('.page-view.active-page').dataset.pageSection, closed: document.getElementById('apexSheet').hidden, more: document.getElementById('apexNavMore').getAttribute('aria-current')})")
    check("Choosing from the sheet opens the page, closes the sheet and marks More", st == {"page": "finance", "closed": True, "more": "page"}, str(st))
    p.click("#apexNavMore"); p.wait_for_timeout(150); p.keyboard.press("Escape"); p.wait_for_timeout(150)
    check("Escape closes the sheet", p.evaluate("() => document.getElementById('apexSheet').hidden"))
    p.click("#apexNavMore"); p.wait_for_timeout(150); p.mouse.click(195, 60); p.wait_for_timeout(150)
    check("Tapping outside closes the sheet", p.evaluate("() => document.getElementById('apexSheet').hidden"))
    p.click("#apexNav .apex-nav-item[data-nav=study]"); p.wait_for_timeout(250)
    check("A tab opens its page and is marked current", p.evaluate("() => document.querySelector('.page-view.active-page').dataset.pageSection === 'study' && document.querySelector('#apexNav [data-nav=study]').getAttribute('aria-current') === 'page'"))
    widths = {}
    for name in PAGES:
        p.evaluate(f"() => apexOpenPage('{name}')"); p.wait_for_timeout(120)
        w = p.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        if w > 2: widths[name] = w
    check("No page scrolls sideways on a phone", not widths, str(widths))
    # A real phone browser zooms the whole app out when anything is wider than
    # the screen, which the check above cannot see. Measure the page width on
    # an emulated phone, with realistic data on every page (an empty page
    # hid a Finance chart that was 590 px wide).
    p.goto(URL.replace("index.html", "manifest.webmanifest")); p.evaluate(SEED); p.goto(URL); p.wait_for_timeout(1500)
    p.evaluate("async () => { for (let i = 0; i < 12; i++) await saveStudyRecord({subject: ['Physics','Chemistry','Mathematics'][i%3], chapter:'Rotational dynamics and angular momentum', minutes: 40 + i*5, date: new Date(Date.now()-i*864e5).toISOString().slice(0,10), type: i%4==0 ? 'Paper Solving' : 'Learning', notes:'', createdAt: new Date().toISOString()}); renderAnalytics(); }")
    zoomed = {}
    for name in PAGES:
        p.evaluate(f"() => apexOpenPage('{name}')"); p.wait_for_timeout(200)
        for t in (["overview", "strength", "endurance", "football", "other", "advanced"] if name == "fitness" else [None]):
            if t: p.evaluate(f"() => {{ fitTab = '{t}'; renderFitness(); }}"); p.wait_for_timeout(100)
            iw = p.evaluate("() => innerWidth")
            if iw != 390: zoomed[name + ("/" + t if t else "")] = iw
    check("With real data, no page is wider than the phone (no zoomed-out layout)", not zoomed, str(zoomed))
    hdr = p.evaluate("() => [...document.querySelectorAll('.header-right > *')].map(e => Math.round(e.getBoundingClientRect().height))")
    check("Header pills stay on one line (44 px is the phone touch-target height)", max(hdr) <= 46, str(hdr))
    check("No page errors (phone)", not errs, "; ".join(errs[:2]))
    ctx.close()
    br.close()
server.shutdown()
passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
