"""APEX 5.8 — the real app on two devices against the real local stack:
Rewards with durations, tiers and filters, claiming once, buying and
equipping cosmetics (synced), monthly targets and goals syncing between
devices and staying private, and the clock style following you.

    python3 tests/cloud/test_58_app.py
    APEX_TEST_KEY=publishable python3 tests/cloud/test_58_app.py   (newer Supabase keys)"""
import datetime as dt, json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
__file__ = str(pathlib.Path(__file__).parent / "test_app_sync.py")
exec(open(__file__).read().split("s = stack.Stack().start()")[0])      # shared helpers: device(), boot(), wait_synced() …
from zoneinfo import ZoneInfo
TODAY = dt.datetime.now(ZoneInfo("Asia/Kolkata")).date()
MONTH = str(TODAY)[:7]
def d(n): return str(TODAY - dt.timedelta(days=n))
def wait_rewards(p, timeout=15000): p.wait_for_function("() => ApexProgression.data() !== null", timeout=timeout)
def uid(name): return psql(f"select user_id from public.profiles where username = '{name}'")
def server_doc(user, key): return psql(f"select data from public.sync_records where user_id = '{uid(user)}' and collection = 'doc' and record_id = '{key}' and not deleted")

s = stack.Stack().start()
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        U = f"r58_{RUN}"

        # ==============================================================
        print("\n=== 1. REWARDS: DURATIONS, TIERS AND FILTERS ===")
        A = device(b); boot(A)
        A.evaluate(f"() => ApexCloud.signUp({{username: '{U}', email: '{U}@apex.test', password: '{PW}'}})"); A.wait_for_timeout(300)
        open_account(A); A.wait_for_timeout(300)
        wait_synced(A)
        wait_rewards(A)
        check("The header shows the balance with the token", A.locator("#headerCredits .apex-token").count() == 1 and A.text_content("#headerCredits").strip().endswith("0"), A.text_content("#headerCredits"))
        A.evaluate("() => apexOpenPage('rewards')"); A.wait_for_timeout(500)
        titles = A.eval_on_selector_all("#rewardsRoot .rw-section > h3", "els => els.map(e => e.textContent)")
        check("Challenges are grouped short-term, medium-term and long-term", titles[:4] == ["Short-term · today", "Medium-term · this week", "Long-term · this month", "Long-term · milestones"], str(titles))
        d0 = A.evaluate("() => ApexProgression.data()")
        n_all = len(d0["daily"]) + len(d0["weekly"]) + len(d0["monthly"]) + len(d0["milestones"])
        check("Every challenge is drawn", A.locator("#rewardsRoot .rw-card").count() == n_all, f"{A.locator('#rewardsRoot .rw-card').count()} vs {n_all}")
        check("Each card shows its tier", A.locator("#rewardsRoot .rw-pill.tier").count() == n_all)
        A.select_option("#rewardsRoot .rw-filter:has-text('Tier') select", "legendary"); A.wait_for_timeout(200)
        check("Filtering by tier shows only that tier", A.locator("#rewardsRoot .rw-card").count() == A.locator("#rewardsRoot .rw-card.tier-legendary").count() > 0)
        A.select_option("#rewardsRoot .rw-filter:has-text('Tier') select", ""); A.select_option("#rewardsRoot .rw-filter:has-text('Duration') select", "short"); A.wait_for_timeout(200)
        check("Filtering by duration shows only that section", A.locator("#rewardsRoot .rw-section").count() == 1 and A.locator("#rewardsRoot .rw-card").count() == len(d0["daily"]))
        A.select_option("#rewardsRoot .rw-filter:has-text('Duration') select", "")
        check("How credits are earned is explained on the page", A.locator("#rewardsRoot .rw-earn").count() == 1)

        # ==============================================================
        print("\n=== 2. CLAIMING PAYS ONCE ===")
        for i in range(3):
            A.evaluate(f"() => saveStudyRecord({{ subject: 'S{i}', chapter: 'C', minutes: 40, date: '{d(0)}', type: 'Learning', notes: '', createdAt: new Date().toISOString() }})")
        A.evaluate("() => saveStudyRecord({ subject: 'S9', chapter: 'C', minutes: 20, date: '" + d(1) + "', type: 'Learning', notes: '', createdAt: new Date().toISOString() })")
        A.wait_for_timeout(300)
        A.evaluate("() => apexOpenPage('rewards')")
        A.wait_for_function("() => { const d = ApexProgression.data(); const m = d && d.milestones.find(c => c.id === 'm-subjects-5'); return false || (d && d.monthly.find(c => c.id === 'mo-subjects-4') || {}).claimable; }", timeout=20000)
        A.select_option("#rewardsRoot .rw-filter:has-text('Status') select", "ready"); A.wait_for_timeout(200)
        card = A.locator("#rewardsRoot .rw-card:has-text('All-rounder')")
        check("A finished long-term challenge is ready to claim (4 subjects this month)", card.count() == 1)
        bal0 = A.evaluate("() => ApexProgression.data().balance")
        btn = card.locator("button:has-text('Claim reward')")
        btn.click(); btn.click(force=True) if btn.count() else None
        A.wait_for_function(f"() => ApexProgression.data().balance > {bal0}", timeout=15000)
        A.wait_for_timeout(800)
        check("Claiming pays the reward once, even with a double click", A.evaluate("() => ApexProgression.data().balance") - bal0 == 35)
        check("…and the ledger has one row for it", psql(f"select count(*) from public.credit_ledger where user_id = '{uid(U)}' and ref like 'mo-subjects-4:%'") == "1")
        check("The message names the reward in credits", "credits" in A.inner_text("#rwMsg"))

        # ==============================================================
        print("\n=== 3. THE STORE: BUY, EQUIP, AND IT FOLLOWS YOU ===")
        psql(f"select public.apex_credit('{uid(U)}', 600, 'grant', 'test-58-app', 'Test credits')")
        A.evaluate("() => ApexProgression.refresh({ force: true })"); A.wait_for_timeout(1200)
        A.click("#rewardsRoot .rw-tabs [data-tab=store]"); A.wait_for_timeout(500)
        cats = A.eval_on_selector_all("#rewardsRoot .rw-section > h3", "els => els.map(e => e.textContent)")
        check("The Store has categories for every kind", all(c in cats for c in ["Colour themes", "Accent colours", "Clock faces", "UI styles", "Heading fonts", "App icons", "Badges", "Frames", "Advanced analytics"]), str(cats))
        check("Prices show the token", A.locator("#rewardsRoot .rw-item .rw-status .apex-token").count() > 20)
        check("Clock faces show a live sample", A.locator("#rewardsRoot .kind-clock .apex-clock-sample").count() == 5)
        A.select_option("#rewardsRoot .rw-filter:has-text('Category') select", "accent"); A.wait_for_timeout(200)
        check("Filtering the Store by category", A.locator("#rewardsRoot .rw-section").count() == 1 and A.locator("#rewardsRoot .rw-item").count() == 6)
        gold = A.locator("#rewardsRoot .rw-item:has-text('Gold accent')")
        gold.locator("button:has-text('Preview')").click(); A.wait_for_timeout(200)
        check("Preview applies the accent without buying", A.evaluate("() => document.documentElement.getAttribute('data-accent')") == "gold" and A.locator("#rwPreview").count() == 1)
        A.click("#rwPreview button:has-text('End preview')"); A.wait_for_timeout(200)
        check("Ending the preview removes it", A.evaluate("() => document.documentElement.getAttribute('data-accent')") is None)
        gold.locator("button:has-text('Buy')").click()
        A.wait_for_function("() => ApexProgression.owns('accent-gold')", timeout=15000); A.wait_for_timeout(500)
        check("Buying records the item as owned", psql(f"select count(*) from public.owned_items where user_id = '{uid(U)}' and item_id = 'accent-gold'") == "1")
        gold = A.locator("#rewardsRoot .rw-item:has-text('Gold accent')")
        check("A bought item can't be bought again (no Buy button)", gold.locator("button:has-text('Buy')").count() == 0)
        gold.locator("button:has-text('Use')").click(); A.wait_for_timeout(300)
        check("Use equips it straight away", A.evaluate("() => document.documentElement.getAttribute('data-accent')") == "gold")
        A.select_option("#rewardsRoot .rw-filter:has-text('Category') select", "frame"); A.wait_for_timeout(200)
        A.locator("#rewardsRoot .rw-item:has-text('Steel frame') button:has-text('Buy')").click()
        A.wait_for_function("() => ApexProgression.owns('frame-steel')", timeout=15000); A.wait_for_timeout(400)
        A.locator("#rewardsRoot .rw-item:has-text('Steel frame') button:has-text('Equip')").click(); A.wait_for_timeout(300)
        check("A frame shows on the player mark", A.locator("#rewardsRoot .apex-mark .frame-steel").count() == 1)
        sync(A); A.wait_for_timeout(800); wait_synced(A)
        doc = json.loads(server_doc(U, "apexCosmetics") or "{}")
        check("Equipped cosmetics are saved to the account", doc.get("accent") == "gold" and doc.get("frame") == "steel", json.dumps(doc)[:160])
        A.reload(); A.wait_for_timeout(1500); wait_rewards(A); A.wait_for_timeout(400)
        check("…and stay owned and equipped after a restart", A.evaluate("() => ApexProgression.owns('accent-gold') && document.documentElement.getAttribute('data-accent') === 'gold'"))
        A.evaluate("() => apexOpenPage('rewards')"); A.wait_for_timeout(300)
        A.click("#rewardsRoot .rw-tabs [data-tab=store]"); A.wait_for_timeout(300)
        A.select_option("#rewardsRoot .rw-filter:has-text('Category') select", "accent"); A.wait_for_timeout(200)
        A.locator("#rewardsRoot .rw-item:has-text('Gold accent') button:has-text('Unequip')").click(); A.wait_for_timeout(200)
        check("Unequip switches back", A.evaluate("() => document.documentElement.getAttribute('data-accent')") is None)
        A.locator("#rewardsRoot .rw-item:has-text('Gold accent') button:has-text('Use')").click(); A.wait_for_timeout(200)
        A.click("#rewardsRoot .rw-tabs [data-tab=history]"); A.wait_for_timeout(300)
        check("History lists purchases with the token", A.locator("#rewardsRoot .rw-history .minus .apex-token").count() >= 2)
        A.evaluate("() => ApexHome.setClockStyle('analogue')")
        # monthly targets and goals on device A
        A.evaluate(f"""() => {{ ApexStore.write('apexCustomTargets', [{{ id: 'mt-sync-1', month: '{MONTH}', title: 'Complete 10 Physics papers', type: 'numeric', track: 'manual', target: 10, unit: 'papers', progress: 3, status: 'active', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }}]);
            ApexStore.write('apexGoals', [{{ id: 'g-sync-1', title: 'Score 250+', type: 'numeric', target: 250, progress: 100, status: 'in_progress', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }}]); }}""")
        sync(A); A.wait_for_timeout(800); wait_synced(A)
        check("Monthly targets reach the account (collection mtargets)", server_count(U, "mtargets") == 1)
        check("Goals reach the account (collection goals)", server_count(U, "goals") == 1)

        # ==============================================================
        print("\n=== 4. A SECOND DEVICE ===")
        B = device(b); boot(B)
        B.evaluate(f"() => ApexCloud.signIn('{U}', '{PW}')"); B.wait_for_timeout(400)
        open_account(B); B.wait_for_timeout(400)
        try: wait_synced(B, 20000)
        except Exception: pass
        B.wait_for_timeout(1500); sync(B); B.wait_for_timeout(1200)
        try: wait_rewards(B)
        except Exception: pass
        B.wait_for_timeout(800)
        check("The second device gets the monthly target", B.evaluate("() => ApexTargets.load().some(t => t.id === 'mt-sync-1')"))
        check("…and the goal", B.evaluate("() => ApexGoals.load().some(g => g.id === 'g-sync-1')"))
        check("…and the equipped accent (once it knows the account owns it)", B.evaluate("() => document.documentElement.getAttribute('data-accent')") == "gold")
        check("…and the analogue clock", B.evaluate("() => ApexHome.clockPrefs().style") == "analogue" and B.locator("#apexClock .apex-dial").count() == 1)
        B.evaluate("() => ApexTargets.addProgress(ApexTargets.load().find(t => t.id === 'mt-sync-1'), 4)")
        sync(B); B.wait_for_timeout(800); wait_synced(B)
        sync(A); A.wait_for_timeout(1200); wait_synced(A)
        check("Progress made on one device appears on the other (3 + 4 = 7)", A.evaluate("() => ApexTargets.load().find(t => t.id === 'mt-sync-1').progress") == 7)

        # ==============================================================
        print("\n=== 5. ANOTHER PLAYER SEES NONE OF IT ===")
        V = f"v58_{RUN}"
        C = device(b); boot(C)
        C.evaluate(f"() => ApexCloud.signUp({{username: '{V}', email: '{V}@apex.test', password: '{PW}'}})"); C.wait_for_timeout(300)
        open_account(C); C.wait_for_timeout(300)
        try: wait_synced(C)
        except Exception: pass
        sync(C); C.wait_for_timeout(1200)
        check("Another player gets none of the first player's targets or goals", C.evaluate("() => ApexTargets.load().length + ApexGoals.load().length") == 0)
        check("…nor their cosmetics", C.evaluate("() => document.documentElement.getAttribute('data-accent')") is None)
        try: wait_rewards(C)
        except Exception: pass
        check("…nor their credits", C.evaluate("() => { const d = ApexProgression.data(); return d ? d.balance : 0; }") == 0)
        errs = A._errs + B._errs + C._errs
        check("No page errors on any device", not errs, str(errs[:3]))
        b.close()
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
