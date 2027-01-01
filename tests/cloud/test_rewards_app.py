"""APEX 5.6 Part 3 — the real app's rewards against the real local stack.
    python3 tests/cloud/test_rewards_app.py"""
import datetime as dt, json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
__file__ = str(pathlib.Path(__file__).parent / "test_app_sync.py")
exec(open(__file__).read().split("s = stack.Stack().start()")[0])      # shared helpers: device(), boot(), wait_synced() …

TODAY = dt.date.today()
def days_ago(n): return str(TODAY - dt.timedelta(days=n))
SEED = """() => {
  const study = [], fitness = [];
  for (let i = 0; i < 6; i++) study.push({subject: i % 2 ? 'Physics' : 'Maths', chapter: 'c' + i, minutes: 600, date: '__D__', type: i == 0 ? 'Paper Solving' : 'Learning', notes: '', createdAt: '2026-10-01T00:00:00Z'});
  for (let i = 0; i < 30; i++) { const d = new Date(); d.setDate(d.getDate() - 40 - i);
    fitness.push({id: 'fit-s' + i, kind: 'strength', exercise: i % 2 ? 'Push-ups' : 'Squats', sets: [10 + (i % 5), 8], totalReps: 18 + (i % 5), date: d.toISOString().slice(0, 10), notes: '', createdAt: d.toISOString()}); }
  localStorage.setItem('apexFitnessRecords', JSON.stringify(fitness));
  localStorage.setItem('apexXPState', JSON.stringify({totalXP: 1250, awarded: {}, seeded: true}));
  localStorage.setItem('apexSeedStudy', JSON.stringify(study));
}""".replace("__D__", days_ago(30))
SAVE_STUDY = "() => Promise.all(JSON.parse(localStorage.getItem('apexSeedStudy') || '[]').map(r => saveStudyRecord(r)))"

def open_rewards(p, tab=None):
    p.evaluate("() => apexOpenPage('rewards')"); p.wait_for_timeout(300)
    p.wait_for_function("() => !document.querySelector('#rewardsRoot') || !ApexCloud.status().signedIn || ApexProgression.data() !== null", timeout=15000)
    if tab: p.evaluate(f"() => ApexProgression.showTab('{tab}')"); p.wait_for_timeout(150)
def balance(p): return p.evaluate("() => (ApexProgression.data() || {}).balance")

s = stack.Stack().start()
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        U = f"rw_{RUN}"

        # ==============================================================
        print("\n=== 1. WITHOUT CLOUD: EVERYTHING STILL WORKS, LOCKS SHOW ===")
        P = device(b, configured=False); boot(P)
        P.evaluate("() => apexOpenPage('rewards')"); P.wait_for_timeout(300)
        check("Rewards page explains an account is needed", "need an APEX account" in P.text_content("#rewardsRoot"))
        check("Header button reads REWARDS", "REWARDS" in P.text_content("#headerCredits").upper())
        P.evaluate("() => { apexOpenPage('fitness'); fitTab = 'advanced'; renderFitness(); }"); P.wait_for_timeout(200)
        check("Fitness → Advanced shows all four modules locked, with what they contain", P.evaluate("() => document.querySelectorAll('#fitRoot .adv-locked').length") == 4)
        check("Basic fitness analytics remain free", P.evaluate("() => { fitTab = 'overview'; renderFitness(); return !document.querySelector('#fitRoot .adv-locked'); }"))
        check("Study insights show as locked with a preview", "Study insights" in P.text_content("#studyInsights") and "🔒" in P.text_content("#studyInsights"))
        P.evaluate("() => apexOpenPage('settings')"); P.wait_for_timeout(200)
        check("Theme picker shows the 13 reward themes as locked (5.8 adds 6)", P.evaluate("() => document.querySelectorAll('.theme-options[aria-label=Theme] .theme-option.is-locked').length") == 13)
        check("The cosmetics picker shows every locked cosmetic (5.8: 31)", P.evaluate("() => document.querySelectorAll('#settingsRewards .theme-option.is-locked').length") == 31)
        check("A locked theme cannot be applied", P.evaluate("() => apexSetTheme('ocean') === false && apexGetTheme() === 'default'"))
        check("The five original themes stay free", P.evaluate("() => ['emerald','violet','crimson','graphite','default'].every(t => apexSetTheme(t))"))
        P.evaluate("() => apexSetTheme('default')")
        check("No page errors", not P._errs, "; ".join(P._errs[:2]))
        P._ctx.close()

        # ==============================================================
        print("\n=== 2. STARTING GRANT FOR AN EXISTING PLAYER ===")
        A = device(b); boot(A, SEED); A.evaluate(SAVE_STUDY); A.wait_for_timeout(300)
        A.evaluate(f"() => ApexCloud.signUp({{username: '{U}', email: '{U}@apex.test', password: '{PW}'}})"); A.wait_for_timeout(500)
        A.evaluate("() => ApexCloud.linkDevice()"); A.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(A); A.wait_for_timeout(1500)
        open_rewards(A); A.wait_for_timeout(1500)
        # 60 h × 2 = 120 ; 30 workouts × 3 = 90 ; level 6 → 75  = 285
        check("Starting grant paid from history (120 + 90 + 75 = 285)", balance(A) == 285 and "285" in A.text_content("#rewardsRoot .rw-balance") and A.locator("#rewardsRoot .rw-balance .apex-token").count() == 1, str(balance(A)))
        check("The welcome message explains where it came from", "60 study hours" in A.text_content("#rwMsg"), A.text_content("#rwMsg"))
        check("Header shows the balance with the token", "285" in A.text_content("#headerCredits") and A.locator("#headerCredits .apex-token").count() == 1)
        A.reload(); A.wait_for_timeout(2500); open_rewards(A)
        check("The grant is not paid again on the next visit", balance(A) == 285)

        # ==============================================================
        print("\n=== 3. CHALLENGES ===")
        d = A.evaluate("() => ApexProgression.data()")
        check("5.8: today, this week, this month and 49 milestones", len(d["daily"]) >= 9 and len(d["weekly"]) >= 12 and len(d["monthly"]) == 32 and len(d["milestones"]) == 49)
        ready = [m["id"] for m in d["milestones"] if m["claimable"]]
        check("Milestones the history already meets are claimable", {"m-study-10h", "m-study-50h", "m-fit-days-10", "m-fit-days-30"} <= set(ready), str(ready))
        A.click(".rw-card:has-text('First ten hours') button:has-text('Claim reward')"); A.wait_for_timeout(1500)
        check("Claiming in the app pays the reward", balance(A) == 315 and "+30 credits" in A.text_content("#rwMsg"), f"{balance(A)} {A.text_content('#rwMsg')}")
        check("The card then shows Claimed", "Claimed ✓" in A.evaluate("() => [...document.querySelectorAll('.rw-card')].find(c => c.textContent.includes('First ten hours')).textContent"))
        A.click(".rw-card:has-text('Fifty hours') button:has-text('Claim reward')"); A.wait_for_timeout(1500)
        A.click(".rw-card:has-text('Thirty training days') button:has-text('Claim reward')"); A.wait_for_timeout(1500)
        check("Milestones with unlocks give the item (Study insights, Training load)", A.evaluate("() => ApexProgression.owns('analytics-study') && ApexProgression.owns('analytics-training-load')"))
        check("Progress shows in readable units", "60h / 50h" in A.text_content("#rewardsRoot") or "50h / 50h" in A.text_content("#rewardsRoot"))
        bal_after_claims = balance(A)
        check("Balance after three milestones (285 + 30 + 100 + 120 = 535)", bal_after_claims == 535, str(bal_after_claims))

        # ==============================================================
        print("\n=== 4. PREVIEW, BUY, USE ===")
        open_rewards(A, "store")
        A.click(".rw-card:has-text('Sakura') button:has-text('Preview')"); A.wait_for_timeout(200)
        check("Preview changes the look", A.evaluate("() => document.documentElement.dataset.theme") == "sakura")
        check("…without saving anything", A.evaluate("() => localStorage.getItem('apexTheme')") in (None, "default"))
        A.click("#rwPreview button:has-text('End preview')"); A.wait_for_timeout(150)
        check("Ending the preview restores the theme", A.evaluate("() => document.documentElement.dataset.theme") is None)
        A.click(".rw-card:has-text('Frosted glass') button:has-text('Preview')"); A.wait_for_timeout(150)
        A.evaluate("() => apexOpenPage('home')"); A.wait_for_timeout(150)
        check("Leaving the Store ends a preview", A.evaluate("() => !document.documentElement.dataset.style && !document.getElementById('rwPreview')"))
        open_rewards(A, "store")
        A.click(".rw-card:has-text('Ocean') button:has-text('Buy')"); A.wait_for_timeout(1500)
        check("Buying takes the price (5.8: 180)", balance(A) == 355 and A.evaluate("() => ApexProgression.owns('theme-ocean')"), str(balance(A)))
        A.click(".rw-card:has-text('Ocean') button:has-text('Use')"); A.wait_for_timeout(200)
        check("Using a bought theme applies and saves it", A.evaluate("() => document.documentElement.dataset.theme === 'ocean' && localStorage.getItem('apexTheme') === 'ocean'"))
        A.click(".rw-card:has-text('Soft corners') button:has-text('Buy')"); A.wait_for_timeout(1500)
        A.click(".rw-card:has-text('Soft corners') button:has-text('Use')"); A.wait_for_timeout(200)
        A.click(".rw-card:has-text('Ember icon') button:has-text('Buy')"); A.wait_for_timeout(1500)
        A.click(".rw-card:has-text('Ember icon') button:has-text('Use')"); A.wait_for_timeout(300)
        check("Style and icon applied", A.evaluate("() => document.documentElement.dataset.style === 'rounded' && document.querySelector(\"link[rel~='icon']\").href.includes('ember-64')"))
        check("Balance after three purchases (5.8 prices: 535 − 180 − 145 − 120 = 90)", balance(A) == 90, str(balance(A)))
        buy = A.evaluate("() => [...document.querySelectorAll('.rw-card')].find(c => c.textContent.includes('Strength progress')).querySelector('button:last-child')")
        check("Unaffordable items show how much more is needed and cannot be bought",
              A.evaluate("() => { const c = [...document.querySelectorAll('.rw-card')].find(c => c.textContent.includes('Strength progress')); return c.textContent.includes('390 more needed') && [...c.querySelectorAll('button')].find(x => x.textContent.startsWith('Buy')).disabled; }"))
        check("Owned items cannot be bought again (no Buy button)", A.evaluate("() => ![...[...document.querySelectorAll('.rw-card')].find(c => c.textContent.includes('Ocean')).querySelectorAll('button')].some(x => x.textContent.startsWith('Buy'))"))
        A.reload(); A.wait_for_timeout(2500)
        check("Owned theme, style and icon survive a restart", A.evaluate("() => document.documentElement.dataset.theme === 'ocean' && document.documentElement.dataset.style === 'rounded' && document.querySelector(\"link[rel~='icon']\").href.includes('ember')"))
        A.evaluate("() => apexOpenPage('settings')"); A.wait_for_timeout(300)
        check("Settings: Ocean is no longer locked; Style & Icon card lists rewards", A.evaluate("() => !document.querySelector('.theme-option[data-theme=ocean]').classList.contains('is-locked') && !!document.getElementById('settingsRewards')"))

        # ==============================================================
        print("\n=== 5. TAMPERING WITH THE DEVICE CHANGES NOTHING ===")
        A.evaluate("() => { const c = JSON.parse(localStorage.getItem('apexProgressionCache')); c.data.balance = 99999; c.data.owned.push({id: 'analytics-strength', how: 'purchase'}, {id: 'theme-sakura', how: 'purchase'}); localStorage.setItem('apexProgressionCache', JSON.stringify(c)); }")
        r = A.evaluate("() => ApexCloud._internal.rpc('purchase_item', {p_item: 'analytics-football'})")
        check("The server refuses a purchase the real balance cannot cover", r["ok"] is False and r["reason"] == "insufficient", json.dumps(r))
        A.evaluate("() => apexSetTheme('sakura')")
        A.evaluate("() => ApexProgression.refresh({force: true})"); A.wait_for_timeout(1500)
        check("The next refresh restores the real balance and items", balance(A) == 90 and not A.evaluate("() => ApexProgression.owns('analytics-strength')"))
        check("…and an unowned theme falls back", A.evaluate("() => document.documentElement.dataset.theme") != "sakura")
        A.evaluate("() => apexSetTheme('ocean')")

        # ==============================================================
        print("\n=== 6. ADVANCED ANALYTICS FROM REAL RECORDS ===")
        A.evaluate("() => { apexOpenPage('fitness'); fitTab = 'advanced'; renderFitness(); }"); A.wait_for_timeout(300)
        txt = A.text_content("#fitRoot")
        check("Unlocked: Training load renders from the records", "TRAINING LOAD & CONSISTENCY" in txt.upper() and "rest days logged" in txt)
        tallest = A.evaluate("() => Math.max(...[...document.querySelectorAll('#fitRoot .adv-bars i')].map(i => i.getBoundingClientRect().height))")
        check("The weekly chart draws real bars on screen (not collapsed)", tallest > 60, f"tallest bar {tallest:.0f}px")
        check("Still locked: the other three show previews", A.evaluate("() => document.querySelectorAll('#fitRoot .adv-locked').length") == 3)
        A.evaluate("() => { for (let i = 0; i < 6; i++) { const d = new Date(); d.setDate(d.getDate() - i); fit.push({id: 'load-' + i, kind: 'strength', exercise: 'Dips', sets: [8], totalReps: 8, date: d.toISOString().slice(0,10), notes: '', createdAt: d.toISOString()}); } fit.push({id:'old-wk', kind:'strength', exercise:'Dips', sets:[5], totalReps:5, date: new Date(Date.now()-9*864e5).toISOString().slice(0,10), notes:'', createdAt:new Date().toISOString()}); saveFit(); fitTab = 'advanced'; renderFitness(); }")
        check("A sudden jump in training load triggers the injury-risk caution", A.evaluate("() => !!document.querySelector('#fitRoot .adv-warn')") or "usual" in A.text_content("#fitRoot"))
        A.evaluate("() => apexOpenPage('study')"); A.wait_for_timeout(300)
        si = A.text_content("#studyInsights")
        check("Study insights unlocked and built from study records", "STUDY INSIGHTS" in si.upper() and "consistency" in si and "Paper Solving" in si, si[:120])

        # ==============================================================
        print("\n=== 7. HISTORY, OFFLINE, SIGN-OUT ===")
        open_rewards(A, "history")
        h = A.text_content("#rewardsRoot")
        check("History lists the grant, claims and purchases with balances", all(x in h for x in ["Starting credits", "First ten hours", "Ocean", "+285", "-180"]), h[:160])
        A._ctx.set_offline(True); A.evaluate("() => window.dispatchEvent(new Event('offline'))")
        open_rewards(A, "challenges"); A.wait_for_timeout(300)
        check("Offline: the last update is shown and claiming is disabled", "Offline" in A.text_content("#rewardsRoot") and A.evaluate("() => [...document.querySelectorAll('.rw-card button')].every(b => b.disabled)"))
        A._ctx.set_offline(False)
        A.evaluate("() => ApexCloud.signOut()"); A.wait_for_timeout(800); A.reload(); A.wait_for_timeout(2000)
        check("Signed out: reward theme, style and icon are not used", A.evaluate("() => !document.documentElement.dataset.theme && !document.documentElement.dataset.style && !document.querySelector(\"link[rel~='icon']\").href.includes('ember')"))
        check("Signed out: no credits are shown", "REWARDS" in A.text_content("#headerCredits").upper() and A.evaluate("() => ApexProgression.data()") is None)

        # ==============================================================
        print("\n=== 8. XP RESET NOW CARRIES ACROSS DEVICES ===")
        U2 = f"xr_{RUN}"
        X = device(b); boot(X, "() => localStorage.setItem('apexXPState', JSON.stringify({totalXP: 400, awarded: {a: 1}, seeded: true}))")
        X.evaluate(f"() => ApexCloud.signUp({{username: '{U2}', email: '{U2}@apex.test', password: '{PW}'}})"); X.wait_for_timeout(400)
        X.evaluate("() => ApexCloud.linkDevice()"); X.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(X); X.wait_for_timeout(1200)
        Y = device(b); boot(Y)
        Y.evaluate(f"() => ApexCloud.signIn('{U2}', '{PW}')"); Y.wait_for_timeout(400); Y.evaluate("() => ApexCloud.linkDevice()")
        for _ in range(2): Y.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(Y); Y.wait_for_timeout(800)
        check("Second device receives the XP", Y.evaluate("() => xpState.totalXP") == 400)
        X.evaluate("() => { xpState = xpBlankState(); xpState.seeded = true; xpState.resetAt = new Date().toISOString(); xpLedger = []; xpSaveState(); xpSaveLedger(); }")
        for _ in range(2):
            X.wait_for_timeout(700); X.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(X)
            Y.wait_for_timeout(700); Y.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(Y)
        check("A reset on one device resets the other", Y.evaluate("() => xpState.totalXP") == 0 and X.evaluate("() => xpState.totalXP") == 0, f"X {X.evaluate('() => xpState.totalXP')} Y {Y.evaluate('() => xpState.totalXP')}")
        Y.evaluate("() => { xpState.totalXP += 20; xpSaveState(); }")
        for _ in range(2):
            Y.wait_for_timeout(700); Y.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(Y)
            X.wait_for_timeout(700); X.evaluate("() => ApexCloud.syncNow('t')"); wait_synced(X)
        check("XP earned after the reset counts on both", X.evaluate("() => xpState.totalXP") == 20 and Y.evaluate("() => xpState.totalXP") == 20)
        for p_ in (A, X, Y):
            check("No page errors", not p_._errs, "; ".join(p_._errs[:2]))
        b.close()
finally:
    s.stop(); APP.shutdown()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
