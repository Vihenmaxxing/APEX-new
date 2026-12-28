"""APEX 5.6 — Part 5 (Android alarm settings and file handling), web side.

The native alarm itself (android-plugins/apex-alarm) is Java; its timing and
maths logic is tested on the JVM (android-plugins/apex-alarm/test-jvm), and
the whole plugin is compile-checked against the Android API. Ringing on a
real phone can only be checked on a phone.

This suite checks the web side in headless Chromium:
  * on the web and the Windows app, Settings explains where the alarm works;
  * on "Android", the settings screen sends the right instructions to the
    native plugin. Here the plugin is a TEST DOUBLE installed by the test
    (window.Capacitor with a recording "ApexAlarm" plugin), not the real one.

    python3 tests/suite_56_part5.py
"""
import base64, functools, json, pathlib, sys, threading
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

# A recording stand-in for the native plugin (TEST DOUBLE).
FAKE_ANDROID = """
window.__calls = [];
window.__status = { sdk: 35, exactAlarms: false, notifications: false, fullScreen: true, batteryUnrestricted: false, ringing: false };
(() => {
  let alarms = [], nextId = 1;
  const rec = (m, a) => { window.__calls.push({ m, a: JSON.parse(JSON.stringify(a || {})) }); };
  const plugin = {
    list: async () => { rec('list'); return { alarms: alarms.map(a => ({ ...a })), exactAlarms: window.__status.exactAlarms }; },
    status: async () => { rec('status'); return { ...window.__status }; },
    save: async (o) => { rec('save', o); const a = { ...o.alarm }; if (!a.id) a.id = nextId++; a.nextAt = Date.now() + 3 * 3600e3 + 20 * 60e3;
                         alarms = alarms.filter(x => x.id !== a.id).concat([a]); return { alarm: a, exact: window.__status.exactAlarms }; },
    remove: async (o) => { rec('remove', o); alarms = alarms.filter(x => x.id !== o.id); return { removed: true }; },
    setEnabled: async (o) => { rec('setEnabled', o); const a = alarms.find(x => x.id === o.id); if (a) a.enabled = o.enabled; return { alarm: a }; },
    requestNotifications: async () => { rec('requestNotifications'); window.__status.notifications = true; return { ...window.__status }; },
    openSettings: async (o) => { rec('openSettings', o); },
    pickSystemSound: async () => { rec('pickSystemSound'); return { sound: 'content://media/internal/audio/media/42', soundName: 'Oxygen' }; },
    importSound: async () => { rec('importSound'); throw new Error('cancelled'); },
    preview: async (o) => { rec('preview', o); },
    stopPreview: async () => { rec('stopPreview'); },
    testAlarm: async (o) => { rec('testAlarm', o); return { seconds: o.seconds, exact: false }; },
    practice: async (o) => { rec('practice', o); },
    saveFile: async (o) => { rec('saveFile', { name: o.name, mime: o.mime, bytes: o.data.length, data: o.data }); return { name: o.name, location: 'Downloads/APEX/' + o.name, uri: 'content://x' }; },
    openFile: async (o) => { rec('openFile', { name: o.name, mime: o.mime, data: o.data }); }
  };
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', registerPlugin: (n) => n === 'ApexAlarm' ? plugin : null };
})();
"""

def calls(p, m=None):
    c = p.evaluate("() => window.__calls")
    return [x for x in c if m is None or x["m"] == m]

def open_alarm(p):
    p.evaluate("() => apexOpenPage('settings')"); p.wait_for_timeout(500)

with sync_playwright() as pw:
    br = pw.chromium.launch()

    # ===================================================================
    print("\n=== 1. WEB AND WINDOWS: THE ALARM EXPLAINS WHERE IT WORKS ===")
    for label, init in [("web", ""), ("Windows app", "window.__TAURI__ = {};")]:
        ctx = br.new_context(viewport={"width": 1280, "height": 900}, service_workers="block", accept_downloads=True)
        if init: ctx.add_init_script(init)
        p = ctx.new_page(); errs = []; p.on("pageerror", lambda e: errs.append(str(e)[:120]))
        p.goto(URL); p.wait_for_timeout(1200); open_alarm(p)
        groups = p.evaluate("() => [...document.querySelectorAll('.settings-group > h2')].map(h => h.textContent)")
        check(f"[{label}] Settings has an Alarm section, after Quotes", groups == ["Account & sync", "Appearance", "Rewards", "Quotes", "Alarm", "Data & backups", "About"], str(groups))
        t = p.text_content("#settingsAlarm")
        where = "the Windows app" if label == "Windows app" else "a web browser"
        check(f"[{label}] It says the alarm runs on the Android app, and why not here", "Android app" in t and where in t and "browsers pause" in t, t[:90])
        check(f"[{label}] No alarm controls are offered", not p.query_selector("#settingsAlarm .alarm-editor, #settingsAlarm .alarm-list"))
        if label == "web":
            p.evaluate("() => { localStorage.setItem('apexFinanceTx', JSON.stringify([{id:'f1',kind:'out',amount:50,category:'Travel',note:'',date:'2026-12-01',createdAt:'2026-12-01T00:00:00Z'}])); apexOpenPage('finance'); }")
            p.wait_for_timeout(300)
            with p.expect_download() as dl: p.click("#fnExportCsv")
            check("[web] Downloads still work the normal way", dl.value.suggested_filename.endswith(".csv"))
        check(f"[{label}] No page errors", not errs, "; ".join(errs[:2]))
        ctx.close()

    # ===================================================================
    print("\n=== 2. ANDROID: READINESS CHECKLIST (plugin is a test double) ===")
    ctx = br.new_context(viewport={"width": 390, "height": 844}, service_workers="block", is_mobile=True, has_touch=True)
    ctx.add_init_script(FAKE_ANDROID)
    p = ctx.new_page(); errs = []; p.on("pageerror", lambda e: errs.append(str(e)[:120])); p.on("dialog", lambda d: d.accept()); p.add_init_script("window.__APEX_TEST_DIALOG__ = (kind, o) => kind === 'confirm' ? true : kind === 'choose' ? ((o.options || []).find(x => x.primary) || (o.options || [])[0] || {}).value : undefined;")
    p.goto(URL); p.wait_for_timeout(1200)
    check("The Android bridge finds the native plugin", p.evaluate("() => ApexNative.isAndroid && ApexNative.available"))
    open_alarm(p)
    rows = p.evaluate("() => [...document.querySelectorAll('.alarm-check')].map(r => ({cls: r.className, text: r.querySelector('strong').textContent, fix: !!r.querySelector('button')}))")
    check("Checklist: notifications, exact alarms, full-screen, battery", len(rows) == 4 and "Notifications" in rows[0]["text"] and "Exact alarms" in rows[1]["text"], str([r["text"] for r in rows]))
    check("Missing permissions are flagged with a fix button; granted ones are not",
          "bad" in rows[0]["cls"] and rows[0]["fix"] and "bad" in rows[1]["cls"] and "ok" in rows[2]["cls"] and not rows[2]["fix"], str(rows))
    p.click(".alarm-check:has-text('Notifications') button"); p.wait_for_timeout(300)
    check("“Allow” asks Android for notification permission", len(calls(p, "requestNotifications")) == 1 and p.evaluate("() => document.querySelector('.alarm-check').className.includes('ok')"))
    p.click(".alarm-check:has-text('Exact alarms') button"); p.wait_for_timeout(200)
    check("“Open settings” goes to Android's exact-alarm screen", calls(p, "openSettings")[-1]["a"] == {"what": "exact"})
    p.evaluate("() => { window.__status.exactAlarms = true; document.dispatchEvent(new Event('visibilitychange')); }"); p.wait_for_timeout(400)
    check("Coming back from Android's settings refreshes the checklist", p.evaluate("() => document.querySelectorAll('.alarm-check.bad').length") == 0)

    # ===================================================================
    print("\n=== 3. ANDROID: CREATING, EDITING AND DELETING ALARMS ===")
    check("Empty list says so", "No alarms yet" in p.text_content("#settingsAlarm"))
    p.click("#settingsAlarm button:has-text('Add an alarm')"); p.wait_for_timeout(150)
    check("A new alarm defaults to weekdays, medium maths, no snooze", p.evaluate("() => document.querySelector('.alarm-note').textContent") == "Repeats: Weekdays.")
    p.fill("#alarmTime", "05:45"); p.fill("#alarmLabel", "Physics revision")
    p.click(".alarm-day[aria-label=Sat]"); p.wait_for_timeout(50)
    p.click(".alarm-seg button:has-text('Hard')"); p.wait_for_timeout(50)
    check("The difficulty explains itself with an example", "23 × 17" in p.text_content(".alarm-editor"))
    p.select_option(".alarm-editor select >> nth=1", "5"); p.wait_for_timeout(80)
    check("Turning snooze on offers a limit", p.query_selector(".alarm-field:has-text('Snooze at most')") is not None)
    p.fill("#alarmTime", "05:45"); p.fill("#alarmLabel", "Physics revision")
    p.click(".alarm-editor button[type=submit]"); p.wait_for_timeout(400)
    s = calls(p, "save")[-1]["a"]["alarm"]
    check("Saving sends the alarm to Android exactly as set", (s["hour"], s["minute"], s["days"], s["difficulty"], s["snoozeMinutes"], s["label"]) == (5, 45, 63, "hard", 5, "Physics revision"), json.dumps(s)[:160])
    row = p.text_content(".alarm-row")
    check("The list shows time, label, days and difficulty", all(x in row for x in ["05:45", "Physics revision", "Mon, Tue, Wed, Thu, Fri, Sat", "Hard maths"]), row)
    check("…and when it rings next", "rings in 3 h 20 min" in row, row)
    check("A confirmation says when it rings", "Alarm set for 05:45" in p.text_content("#alarmMsg"))
    p.click(".alarm-row .alarm-switch"); p.wait_for_timeout(300)
    check("The switch turns an alarm off on Android", calls(p, "setEnabled")[-1]["a"] == {"id": 1, "enabled": False})
    p.click(".alarm-row button:has-text('Edit')"); p.wait_for_timeout(150)
    p.fill("#alarmTime", "06:00"); p.click(".alarm-editor button[type=submit]"); p.wait_for_timeout(400)
    s = calls(p, "save")[-1]["a"]["alarm"]
    check("Editing keeps the same alarm (same id)", s["id"] == 1 and s["hour"] == 6 and s["minute"] == 0 and len(p.query_selector_all(".alarm-row")) == 1)
    p.click("#settingsAlarm button:has-text('Add an alarm')"); p.wait_for_timeout(150)
    p.fill("#alarmTime", ""); p.click(".alarm-editor button[type=submit]"); p.wait_for_timeout(150)
    check("An alarm without a time is refused with a message", "Choose a time" in p.text_content("#alarmMsg") and len(calls(p, "save")) == 2)
    p.click(".alarm-actions button:has-text('Cancel')"); p.wait_for_timeout(100)
    p.click(".alarm-row button:has-text('Delete')"); p.wait_for_timeout(400)
    check("Delete (after confirming) removes it on Android", calls(p, "remove")[-1]["a"] == {"id": 1} and "No alarms yet" in p.text_content("#settingsAlarm"))

    # ===================================================================
    print("\n=== 4. ANDROID: SOUNDS, TEST ALARM, PRACTICE ===")
    p.click("#settingsAlarm button:has-text('Add an alarm')"); p.wait_for_timeout(150)
    opts = p.evaluate("() => [...document.querySelectorAll('#alarmSound option')].map(o => o.textContent)")
    check("Sounds: the phone's alarm, two APEX tones, a phone sound, or a file", opts == ["Phone’s alarm sound", "APEX Pulse", "APEX Rise", "Choose a phone sound…", "Use an audio file…"], str(opts))
    p.select_option("#alarmSound", "__pick"); p.wait_for_timeout(300)
    check("Choosing a phone sound opens Android's picker and shows the choice", len(calls(p, "pickSystemSound")) == 1 and p.evaluate("() => document.querySelector('#alarmSound').selectedOptions[0].textContent") == "Oxygen")
    p.select_option("#alarmSound", "__file"); p.wait_for_timeout(300)
    check("Cancelling the file picker is quiet and keeps the last choice", len(calls(p, "importSound")) == 1 and p.text_content("#alarmMsg").strip() in ("", "Alarm deleted.") and p.evaluate("() => document.querySelector('#alarmSound').selectedOptions[0].textContent") == "Oxygen")
    p.click(".alarm-inline button:has-text('Preview')"); p.wait_for_timeout(150)
    check("Preview plays the chosen sound", calls(p, "preview")[-1]["a"] == {"sound": "content://media/internal/audio/media/42"})
    p.click(".alarm-actions button:has-text('Test in 10 seconds')"); p.wait_for_timeout(200)
    t = calls(p, "testAlarm")[-1]["a"]
    check("Test alarm rings in 10 seconds with these settings", t["seconds"] == 10 and t["alarm"]["sound"].startswith("content://"), json.dumps(t)[:120])
    p.click(".alarm-actions button:has-text('Try the questions')"); p.wait_for_timeout(150)
    check("“Try the questions” opens the maths screen at the chosen difficulty", calls(p, "practice")[-1]["a"] == {"difficulty": "medium"})

    # ===================================================================
    print("\n=== 5. ANDROID: DOWNLOADS AND OPENING FILES ===")
    p.evaluate("() => { localStorage.setItem('apexFinanceTx', JSON.stringify([{id:'f1',kind:'out',amount:50,category:'Travel',note:'bus',date:'2026-12-01',createdAt:'2026-12-01T00:00:00Z'}])); apexOpenPage('finance'); }")
    p.wait_for_timeout(300)
    p.click("#fnExportJson"); p.wait_for_timeout(700)
    sf = calls(p, "saveFile")
    doc = json.loads(base64.b64decode(sf[-1]["a"]["data"])) if sf else {}
    check("Finance JSON export is saved to Downloads/APEX through Android", sf and sf[-1]["a"]["name"].startswith("apex-finance-") and sf[-1]["a"]["mime"] == "application/json" and doc.get("format") == "apex-finance", str(sf[-1]["a"]["name"] if sf else None))
    p.click("#fnExportCsv"); p.wait_for_timeout(700)
    csv = base64.b64decode(calls(p, "saveFile")[-1]["a"]["data"]).decode("utf-8-sig")
    check("Finance CSV export arrives intact", csv.startswith("Date,Type,Category,Amount") and "bus" in csv, csv[:40])
    p.evaluate("() => apexOpenPage('settings')"); p.wait_for_timeout(300)
    p.click("#settingsData button:has-text('Export data')"); p.wait_for_timeout(900)
    names = [c["a"]["name"] for c in calls(p, "saveFile")]
    check("The full backup export is saved through Android too", any(n.startswith("apex-backup") or n.endswith(".json") and "finance" not in n for n in names), str(names))
    p.evaluate("() => ApexNative.openBlob(new Blob(['%PDF-1.4 test'], {type: 'application/pdf'}), 'JEE Main 2025.pdf')"); p.wait_for_timeout(300)
    of = calls(p, "openFile")[-1]["a"]
    check("A PDF opens in the phone's PDF viewer", of["name"] == "JEE Main 2025.pdf" and of["mime"] == "application/pdf" and base64.b64decode(of["data"]).startswith(b"%PDF"))
    p.evaluate("() => { const a = document.createElement('a'); a.href = 'https://example.com/x'; a.textContent = 'x'; a.id = 'plain'; document.body.appendChild(a); }")
    before = len(calls(p, "saveFile"))
    p.evaluate("() => { const a = document.createElement('a'); a.href = '#'; a.click(); }")
    check("Ordinary links are left alone", len(calls(p, "saveFile")) == before)
    check("No page errors (Android)", not errs, "; ".join(errs[:2]))
    ctx.close()

    # ===================================================================
    print("\n=== 6. WORDING HELPERS ===")
    ctx = br.new_context(service_workers="block"); p = ctx.new_page(); p.goto(URL); p.wait_for_timeout(800)
    d = p.evaluate("() => [0, 127, 31, 96, 1 | 4 | 16].map(m => ApexAlarmUI.daysText(m))")
    check("Repeat wording", d == ["Once", "Every day", "Weekdays", "Weekends", "Mon, Wed, Fri"], str(d))
    u = p.evaluate("() => [ApexAlarmUI.untilText(Date.now() + 25*60e3), ApexAlarmUI.untilText(Date.now() + (7*60+5)*60e3)]")
    check("Countdown wording", u == ["rings in 25 min", "rings in 7 h 5 min"], str(u))
    ctx.close()
    br.close()
server.shutdown()
passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
