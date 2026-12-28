"""APEX 5.7 Part 1 — Rewards in the real app against the real local stack.
    python3 tests/cloud/test_57_app.py
    APEX_TEST_KEY=publishable python3 tests/cloud/test_57_app.py   (newer Supabase keys)"""
import datetime as dt, json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
__file__ = str(pathlib.Path(__file__).parent / "test_app_sync.py")
exec(open(__file__).read().split("s = stack.Stack().start()")[0])      # shared helpers: device(), boot(), wait_synced() …

def wait_rewards(p, timeout=15000):
    p.wait_for_function("() => ApexProgression.data() !== null", timeout=timeout)
def ledger(user): return json.loads(psql(f"select coalesce(json_agg(json_build_object('ref', ref, 'amount', amount)), '[]') from public.credit_ledger l join public.profiles p on p.user_id = l.user_id where p.username = '{user}'"))
NO_HOOK = "() => { window.__APEX_TEST_DIALOG__ = undefined; }"

pathlib.Path("/tmp/apex-refused.log").unlink(missing_ok=True)      # only this run's requests count
s = stack.Stack().start()
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        U = f"r57_{RUN}"

        # ==============================================================
        print("\n=== 1. REWARDS LOAD AFTER SIGNING IN, WITHOUT OPENING THE PAGE ===")
        A = device(b); boot(A)
        A.evaluate(f"() => ApexCloud.signUp({{username: '{U}', email: '{U}@apex.test', password: '{PW}'}})"); A.wait_for_timeout(300)
        open_account(A); A.wait_for_timeout(300)       # a device with no data links itself here
        wait_synced(A)
        try: wait_rewards(A); ok = True
        except Exception: ok = False
        check("Credits and challenges are fetched after sign-in and the first sync", ok)
        check("The header shows the balance (◆ 0), not just “Rewards”", A.text_content("#headerCredits").strip() == "◆ 0", A.text_content("#headerCredits"))
        A.evaluate("() => apexOpenPage('rewards')"); A.wait_for_timeout(400)
        check("The page shows today's, this week's and milestone challenges",
              A.locator("#rewardsRoot .rw-section").count() == 3 and A.locator("#rewardsRoot .rw-card").count() == 4 + 5 + 17)

        # ==============================================================
        print("\n=== 2. THE 5.6 FAILURE: PROFILE NOT LOADED ===")
        A.evaluate("() => { ApexStore.remove('apexCloudProfile'); }")
        A._ctx.route("**/rest/v1/rpc/my_profile", lambda r: r.fulfill(status=503, body='{"message":"temporarily unavailable"}', headers={"content-type": "application/json"}))
        A.reload(); A.wait_for_timeout(500)
        A.wait_for_function("() => typeof ApexProgression !== 'undefined'")
        check("Profile missing after a restart", A.evaluate("() => ApexCloud.profile()") is None)
        try: wait_rewards(A); ok = True
        except Exception: ok = False
        check("Rewards still load (5.6 showed nothing until the profile loaded)", ok and A.evaluate("() => ApexProgression.data().daily.length") == 4)
        A._ctx.unroute("**/rest/v1/rpc/my_profile")

        # ==============================================================
        print("\n=== 3. A SERVER ERROR IS SHOWN, WITH RETRY ===")
        A.evaluate("() => { localStorage.removeItem('apexProgressionCache'); ApexProgression._load.state = 'idle'; }")
        A._ctx.route("**/rest/v1/rpc/my_progression", lambda r: r.fulfill(status=500, body='{"message":"canceling statement due to statement timeout"}', headers={"content-type": "application/json"}))
        A.reload(); A.wait_for_timeout(800)
        A.evaluate("() => apexOpenPage('rewards')")
        A.wait_for_selector("#rewardsRoot .rw-state.is-error", timeout=10000)
        t = A.inner_text("#rewardsRoot .rw-state.is-error")
        check("An error card explains that nothing changed and shows the server's message", "could not be loaded" in t and "statement timeout" in t and "Nothing was changed" in t, t[:140].replace("\n", " | "))
        check("No endless loading placeholder behind the error", A.locator("#rewardsRoot .rw-skeleton").count() == 0)
        A._ctx.unroute("**/rest/v1/rpc/my_progression")
        A.click("#rewardsRoot .rw-state.is-error button:has-text('Retry')")
        try: wait_rewards(A); ok = True
        except Exception: ok = False
        A.wait_for_timeout(300)
        check("Retry loads the rewards and clears the error", ok and A.locator("#rewardsRoot .rw-state.is-error").count() == 0)

        # ==============================================================
        print("\n=== 4. CLAIMING SENDS NEW RECORDS FIRST, AND PAYS ONCE ===")
        A.evaluate("() => apexOpenPage('tasks')")
        for i in range(5):
            A.fill("#taskInput", f"Task {i}"); A.click("#addTaskButton")
        A.wait_for_timeout(100)
        for i in range(5):
            A.click(f"#taskList li:has-text('Task {i}') input[type=checkbox]")
        A.wait_for_timeout(100)
        A.evaluate("() => apexOpenPage('rewards')")
        A.wait_for_function("() => { const d = ApexProgression.data(); const t = d && d.daily.find(c => c.domain === 'tasks'); return t && t.value >= 5; }", timeout=15000)
        check("Opening Rewards counts tasks ticked moments ago (no manual sync)", True)
        before = len(ledger(U))
        card = A.locator("#rewardsRoot .rw-card:has(.rw-domain:text-is('tasks'))").first
        A.evaluate("() => { const c = [...document.querySelectorAll('#rewardsRoot .rw-card')].find(x => x.querySelector('.rw-domain') && x.querySelector('.rw-domain').textContent === 'tasks' && x.querySelector('button')); const btn = c.querySelector('button'); btn.click(); btn.click(); btn.click(); }")
        A.wait_for_timeout(2500)
        led = ledger(U)
        check("Pressing Claim three times pays exactly once", len(led) == before + 1 and any(x["ref"].startswith("d-tasks") for x in led), json.dumps(led))
        check("The card then shows Claimed", "Claimed" in A.inner_text("#rewardsRoot"))

        A.evaluate("() => apexOpenPage('tests')"); A.wait_for_timeout(200)
        A.select_option("#tsSubject", index=0); A.fill("#tsName", "Unit test 4"); A.fill("#tsMarks", "41"); A.fill("#tsMax", "50"); A.click("#tsSave")
        A.wait_for_timeout(100)
        A.evaluate("() => apexOpenPage('rewards')")
        A.wait_for_function("() => { const d = ApexProgression.data(); const t = d && d.weekly.find(c => c.domain === 'tests'); return t && t.value >= 1; }", timeout=15000)
        wk = A.evaluate("() => ApexProgression.data().weekly.find(c => c.domain === 'tests')")
        check("A test recorded on the Tests page counts towards this week's tests challenge", wk["value"] >= 1, json.dumps(wk)[:120])

        # ==============================================================
        print("\n=== 5. BUYING ASKS IN AN APEX DIALOG ===")
        bal = A.evaluate("() => ApexProgression.data().balance")
        psql(f"select public.apex_credit((select user_id from public.profiles where username = '{U}'), 200, 'grant', 'test-topup', 'Test top-up')")
        A.evaluate("() => ApexProgression.refresh({ force: true })"); A.wait_for_timeout(800)
        A.evaluate(NO_HOOK)
        A.evaluate("() => ApexProgression.showTab('store')"); A.wait_for_timeout(200)
        A.click(".rw-card:has-text('Ember icon') button:has-text('Buy')")
        A.wait_for_selector("dialog.apex-dlg[open]")
        t = A.inner_text("dialog.apex-dlg[open]")
        check("The purchase dialog names the item, price and what is left", "Ember icon" in t and "100 ◆" in t and f"{bal + 200 - 100} ◆ left" in t, t[:140].replace("\n", " | "))
        A.click("dialog.apex-dlg[open] .apex-dlg-cancel"); A.wait_for_timeout(400)
        check("Cancel buys nothing", not A.evaluate("() => ApexProgression.owns('icon-ember')") and A.evaluate("() => ApexProgression.data().balance") == bal + 200)
        A.click(".rw-card:has-text('Ember icon') button:has-text('Buy')"); A.wait_for_selector("dialog.apex-dlg[open]")
        A.click("dialog.apex-dlg[open] .apex-dlg-confirm"); A.wait_for_timeout(1500)
        check("Confirming buys it once", A.evaluate("() => ApexProgression.owns('icon-ember')") and A.evaluate("() => ApexProgression.data().balance") == bal + 100)

        # ==============================================================
        print("\n=== 6. A SECOND DEVICE, AND SIGNING OUT ===")
        B = device(b); boot(B)
        B.evaluate(f"() => ApexCloud.signIn('{U}', '{PW}')"); B.wait_for_timeout(300)
        open_account(B); B.wait_for_timeout(300); wait_synced(B)
        try: wait_rewards(B); ok = True
        except Exception: ok = False
        check("Signing in on another device shows the same balance", ok and B.evaluate("() => ApexProgression.data().balance") == bal + 100)
        check("…and the purchased item", B.evaluate("() => ApexProgression.owns('icon-ember')"))
        B.evaluate("() => ApexCloud.signOut()"); B.wait_for_timeout(400)
        check("Signed out: no credits shown, header back to Rewards", B.evaluate("() => ApexProgression.data()") is None and "Rewards" in B.text_content("#headerCredits"))
        B.evaluate("() => apexOpenPage('rewards')"); B.wait_for_timeout(500)
        check("Signed out: the Store catalogue still loads", B.locator("#rewardsRoot").count() == 1 and (B.evaluate("() => ApexProgression.showTab('store')") or True) and B.wait_for_selector(".rw-card:has-text('Ocean')", timeout=8000) is not None)
        for p in (A, B):
            check("No page errors", not p._errs, "; ".join(p._errs[:2]))
        refused = pathlib.Path("/tmp/apex-refused.log")
        if os.environ.get("APEX_TEST_KEY") == "publishable":
            check("With a publishable key, the server refused no request", not refused.exists() or not refused.read_text().strip(), refused.read_text()[:200] if refused.exists() else "")
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
