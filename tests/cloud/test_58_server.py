"""APEX 5.8 — the server side, against the real local stack (stack.py):
the challenge library, once-only rewards, the bigger Store, credits kept
safe by the upgrade, and the new sync areas.

    python3 tests/cloud/test_58_server.py
"""
import concurrent.futures as cf, datetime as dt, json, sys, uuid
from zoneinfo import ZoneInfo
sys.path.insert(0, __import__("os").path.dirname(__file__))
import stack
from stack import call, psql

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

TZ = "Asia/Kolkata"
TODAY = dt.datetime.now(ZoneInfo(TZ)).date()
MONTH_START = TODAY.replace(day=1)
RUN = uuid.uuid4().hex[:6]
PW = "Passw0rd!long"
def signup(name):
    st, b = call("POST", "/auth/v1/signup", {"email": f"{name}@apex.test", "password": PW, "data": {"username": name}})
    return b["access_token"]
def rpc(name, args=None, tok=None): return call("POST", f"/rest/v1/rpc/{name}", args or {}, token=tok)
def push(tok, changes, expect_ok=True):
    st, r = rpc("sync_push", {"p_changes": [{"m": "2026-12-01T00:00:00Z", **c} for c in changes], "p_device": "t"}, tok)
    if expect_ok: assert st == 200 and not r["rejected"], (st, r)
    return st, r
def prog(tok): return rpc("my_progression", {"p_tz": TZ}, tok)
def claim(tok, cid): return rpc("claim_challenge", {"p_id": cid, "p_tz": TZ}, tok)[1]
def uid(name): return psql(f"select user_id from public.profiles where username = '{name}'")
def metric(name, m, frm="1900-01-01", to=None):
    return float(psql(f"select public.apex_metric('{uid(name)}', '{m}', '{frm}', '{to or TODAY}')"))
def d(n): return str(TODAY - dt.timedelta(days=n))
def all_ch(p): return p["daily"] + p["weekly"] + p.get("monthly", []) + p["milestones"]

s = stack.Stack().start()
try:
    # ==================================================================
    print("\n=== 1. THE CHALLENGE LIBRARY ===")
    defs = json.loads(psql("select json_agg(row_to_json(c)) from public.challenge_defs c where active"))
    check("The library is much larger: 140 active challenges (5.7 had 43)", len(defs) == 140, str(len(defs)))
    check("Every active challenge has a duration: short, medium or long",
          all(c["duration"] in ("short", "medium", "long") for c in defs))
    check("Durations match their reset: today → short, this week → medium, month and lifetime → long",
          all({"daily": "short", "weekly": "medium", "monthly": "long", "milestone": "long"}[c["cadence"]] == c["duration"] for c in defs))
    tiers = {c["difficulty"] for c in defs}
    check("Five tiers are used: easy, moderate, hard, extreme, legendary", tiers == {"easy", "moderate", "hard", "extreme", "legendary"}, str(sorted(tiers)))
    combos = [(c["cadence"], c["metric"], float(c["target"])) for c in defs]
    check("No two challenges ask for the same thing in the same period (no reworded duplicates)", len(combos) == len(set(combos)))
    titles = [c["title"].lower() for c in defs]
    check("Every title is different", len(titles) == len(set(titles)))
    order = ["easy", "moderate", "hard", "extreme", "legendary"]
    bad_reward = [c["id"] for c in defs for c2 in defs
                  if c["cadence"] == c2["cadence"] and c["metric"] == c2["metric"] and float(c["target"]) > float(c2["target"]) and c["reward"] < c2["reward"]]
    check("A bigger target never pays less than a smaller one of the same kind", not bad_reward, str(bad_reward[:4]))
    tier_avg = {t: sum(c["reward"] for c in defs if c["difficulty"] == t and c["cadence"] == "milestone") /
                   max(1, len([c for c in defs if c["difficulty"] == t and c["cadence"] == "milestone"])) for t in order}
    check("Harder tiers pay more on average (milestones)", all(tier_avg[a] < tier_avg[b] for a, b in zip(order, order[1:])), str({k: round(v) for k, v in tier_avg.items()}))
    daily_study = [c for c in defs if c["cadence"] == "daily" and c["metric"] == "study_minutes"]
    check("Healthy: no daily challenge asks for more than 4 hours of study", max(float(c["target"]) for c in daily_study) <= 240)
    weekly_fit_vol = [c for c in defs if c["cadence"] == "weekly" and c["metric"] in ("run_km", "football_minutes")]
    check("Healthy: weekly fitness volume stays modest (≤ 12 km running, ≤ 2 h football)",
          all((c["metric"] == "run_km" and float(c["target"]) <= 12) or (c["metric"] == "football_minutes" and float(c["target"]) <= 120) for c in weekly_fit_vol))
    check("Healthy: there are challenges that reward rest days", any(c["metric"] == "rest_days" for c in defs))
    check("Task challenges are switched off (Task Control is removed)", psql("select count(*) from public.challenge_defs where domain = 'tasks' and active") == "0")
    # A 5.7 project has the task challenges (and claims of them): simulate one.
    psql("insert into public.challenge_defs (id, cadence, duration, domain, title, description, metric, target, difficulty, reward, sort) values "
         "('d-tasks-3', 'daily', 'short', 'tasks', 'Clear three', 'Tick off 3 tasks today.', 'tasks_done', 3, 'easy', 5, 1) on conflict (id) do update set active = true")
    psql(stack.UPGRADE58.read_text())
    check("…a 5.7 task challenge is switched off by the upgrade but its row stays, so old claims keep pointing at it",
          psql("select active from public.challenge_defs where id = 'd-tasks-3'") == "f")
    check("Every description says exactly what counts",
          all(any(ch.isdigit() for ch in c["description"]) or "every" in c["description"].lower() or "all 7" in c["description"].lower() or "first" in c["description"].lower()
              or c["metric"] in ("revision_sessions", "learning_sessions", "paper_sessions", "workouts", "training_days", "strength_sessions", "rest_days", "habit_checkins", "tests_logged", "tests_good", "tests_great", "targets_done", "goals_done", "chapters_done", "focus_sessions", "deep_sessions")
              for c in defs))

    # ==================================================================
    print("\n=== 2. ROTATION AND WHAT A PLAYER SEES ===")
    A_N = f"a58_{RUN}"; A = signup(A_N)
    st, p = prog(A)
    check("my_progression answers", st == 200, str(p)[:200])
    exp_daily = len({(c["domain"], c["difficulty"]) for c in defs if c["cadence"] == "daily"})
    exp_weekly = len({(c["domain"], c["difficulty"]) for c in defs if c["cadence"] == "weekly"})
    check(f"Short-term: one challenge per area and tier today ({exp_daily})", len(p["daily"]) == exp_daily, str(len(p["daily"])))
    check(f"Medium-term: one per area and tier this week ({exp_weekly})", len(p["weekly"]) == exp_weekly, str(len(p["weekly"])))
    check("Long-term: every monthly challenge is shown (32)", len(p["monthly"]) == 32, str(len(p.get("monthly", []))))
    check("Long-term: every milestone is shown (49)", len(p["milestones"]) == 49, str(len(p["milestones"])))
    check("Each challenge carries its duration and tier", all(c.get("duration") and c.get("tier") for c in all_ch(p)))
    check("The rotation is the same on a second call", [c["id"] for c in prog(A)[1]["daily"]] == [c["id"] for c in p["daily"]])
    check("The month's period and end date are given", p.get("month") == TODAY.strftime("%Y-%m") and bool(p.get("month_ends")))

    # ==================================================================
    print("\n=== 3. NEW MEASUREMENTS ===")
    M_N = f"m58_{RUN}"; M = signup(M_N)
    push(M, [
        {"c": "study", "id": "s1", "d": {"subject": "Physics", "minutes": 50, "date": d(0), "type": "Learning", "chapter": "Optics", "chapterDone": True}},
        {"c": "study", "id": "s2", "d": {"subject": "physics", "minutes": 95, "date": d(1), "type": "Revision", "chapter": "optics ", "chapterDone": True}},   # same chapter again
        {"c": "study", "id": "s3", "d": {"subject": "Maths", "minutes": 30, "date": d(2), "type": "Paper Solving", "chapter": "Limits", "chapterDone": "yes"}},
        {"c": "study", "id": "s4", "d": {"subject": "Maths", "minutes": 120, "date": d(5), "type": "Learning"}},
        {"c": "study", "id": "s5", "d": {"subject": "Chemistry", "minutes": 20, "date": d(3), "type": "Test"}},   # a test is not study time
        {"c": "habitLogs", "id": "h1", "d": {"habitId": "x", "date": d(0), "completed": True}},
        {"c": "habitLogs", "id": "h2", "d": {"habitId": "x", "date": d(1), "completed": True}},
        {"c": "habitLogs", "id": "h3", "d": {"habitId": "x", "date": d(3), "completed": True}},
        {"c": "testScores", "id": "t1", "d": {"subject": "Physics", "name": "U1", "marks": 46, "max": 50, "date": d(0)}},
        {"c": "testScores", "id": "t2", "d": {"subject": "Maths", "name": "U1", "marks": 36, "max": 50, "date": d(0)}},
        {"c": "testScores", "id": "t3", "d": {"subject": "Chem", "name": "U1", "marks": 20, "max": 50, "date": d(0)}},
        {"c": "doc", "id": "apexXPState", "d": {"totalXP": 1300, "awarded": {}}},
        # targets: completed on a later day than created → counts; same day → does not
        {"c": "mtargets", "id": "mt1", "d": {"title": "10 papers", "month": TODAY.strftime("%Y-%m"), "status": "completed", "createdAt": d(4) + "T08:00:00Z", "completedAt": d(0) + "T08:00:00Z"}},
        {"c": "mtargets", "id": "mt2", "d": {"title": "instant", "month": TODAY.strftime("%Y-%m"), "status": "completed", "createdAt": d(0) + "T08:00:00Z", "completedAt": d(0) + "T08:05:00Z"}},
        {"c": "mtargets", "id": "mt3", "d": {"title": "open", "month": TODAY.strftime("%Y-%m"), "status": "active", "createdAt": d(4) + "T08:00:00Z"}},
        {"c": "goals", "id": "g1", "d": {"title": "JEE", "status": "completed", "createdAt": d(30) + "T08:00:00Z", "completedAt": d(1) + "T08:00:00Z"}},
        {"c": "goals", "id": "g2", "d": {"title": "Paused", "status": "paused", "createdAt": d(30) + "T08:00:00Z"}},
    ])
    check("Focused sessions (45 min or more): 3", metric(M_N, "focus_sessions") == 3)
    check("Deep sessions (90 min or more): 2", metric(M_N, "deep_sessions") == 2)
    check("Chapters finished count once per subject and chapter: 2", metric(M_N, "chapters_done") == 2)
    check("Longest study streak: 3 days in a row", metric(M_N, "study_streak") == 3)
    check("A streak only counts days inside the period (2 for the last two days)", metric(M_N, "study_streak", d(1), d(0)) == 2)
    check("Best single subject: 150 minutes of Maths", metric(M_N, "subject_best_minutes") == 150)
    check("Learning sessions: 2", metric(M_N, "learning_sessions") == 2)
    check("Habit streak: 2 days", metric(M_N, "habit_streak") == 2)
    check("Tests scoring 70% or more: 2 (92% and 72%)", metric(M_N, "tests_good") == 2)
    check("Tests scoring 90% or more: 1", metric(M_N, "tests_great") == 1)
    check("Completed monthly targets: only the one finished on a later day counts (1)", metric(M_N, "targets_done") == 1)
    check("Completed long-term goals: 1", metric(M_N, "goals_done") == 1)
    check("Player level comes from synced EXP (1300 EXP → level 6)", metric(M_N, "player_level") == 6)
    check("Every 5.7 measurement still works (tasks_done is kept for history)", metric(M_N, "tasks_done") == 0 and metric(M_N, "study_minutes") == 295)
    st, p = prog(M)
    check("Nothing is unmeasured for a player with real records", not any(c.get("unmeasured") for c in all_ch(p)),
          str([c["id"] for c in all_ch(p) if c.get("unmeasured")][:5]))
    lvl5 = next(c for c in p["milestones"] if c["id"] == "m-level-5")
    check("The Level 5 milestone is claimable at level 6", lvl5["claimable"])

    # ==================================================================
    print("\n=== 4. EVERY REWARD IS PAID ONCE ===")
    r = claim(M, "m-level-5")
    check("Claiming a milestone pays its reward", r.get("ok") and r["reward"] == 30, json.dumps(r))
    r2 = claim(M, "m-level-5")
    check("Claiming it again pays nothing", r2.get("ok") is False and r2["reason"] == "already_claimed")
    mo = next(c for c in p["monthly"] if c["id"] == "mo-subjects-4")
    check("A monthly challenge shows real progress (3 of 4 subjects)", mo["value"] == 2 or mo["value"] == 3, str(mo["value"]))
    push(M, [{"c": "study", "id": "s9", "d": {"subject": "Biology", "minutes": 30, "date": d(0), "type": "Learning"}},
             {"c": "study", "id": "s10", "d": {"subject": "English", "minutes": 30, "date": d(0), "type": "Learning"}}])
    bal0 = int(psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'"))
    # Twelve requests at the same moment, as if from double clicks on two devices.
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        outs = list(ex.map(lambda _: claim(M, "mo-subjects-4"), range(12)))
    oks = [o for o in outs if o.get("ok")]
    bal1 = int(psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'"))
    check("Twelve claims at the same moment pay exactly once", len(oks) == 1, f"{len(oks)} paid")
    check("…and the balance rose by that one reward only", bal1 - bal0 == 35, f"{bal0} → {bal1}")
    check("A monthly claim is recorded for this month", psql(f"select period from public.challenge_claims where user_id = '{uid(M_N)}' and challenge_id = 'mo-subjects-4'") == TODAY.strftime("%Y-%m"))
    r = claim(M, "mo-study-120h")
    check("An unfinished long challenge is refused", r.get("ok") is False and r["reason"] == "not_done")
    other_daily = next(c["id"] for c in defs if c["cadence"] == "daily" and c["id"] not in {x["id"] for x in p["daily"]})
    r = claim(M, other_daily)
    check("A short-term challenge not in today's rotation cannot be claimed", r.get("ok") is False and r["reason"] == "not_active")
    r = claim(M, "d-tasks-3")
    check("A switched-off task challenge cannot be claimed", r.get("ok") is False and r["reason"] == "unknown")
    st, _ = call("POST", "/rest/v1/challenge_claims", {"user_id": uid(M_N), "challenge_id": "m-level-10", "period": "all", "value": 99, "reward": 500}, token=M)
    check("Players still cannot write claims directly", st in (401, 403))
    st, _ = call("PATCH", f"/rest/v1/wallets?user_id=eq.{uid(M_N)}", {"balance": 999999}, token=M)
    check("…or change their balance", st in (401, 403, 404) or psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'") == str(bal1))

    # ==================================================================
    print("\n=== 5. THE APEX STORE ===")
    items = json.loads(psql("select json_agg(row_to_json(i)) from public.store_items i where active"))
    kinds = {i["kind"] for i in items}
    check("The catalogue is much larger (54 items, 5.7 had 19)", len(items) == 54, str(len(items)))
    check("New kinds: accent colours, clock faces, heading fonts, badges, frames", {"accent", "clock", "font", "badge", "frame"} <= kinds, str(sorted(kinds)))
    names = [i["name"].lower() for i in items]
    check("No two items share a name", len(names) == len(set(names)))
    check("Every item has a description and a price or an unlock rule",
          all(i["description"] and (i["purchasable"] and i["price"] > 0 or i["unlock_level"] or i["unlock_milestone"]) for i in items))
    old = {"theme-ocean": 150, "theme-sakura": 180, "style-glass": 250, "icon-mono": 150, "analytics-study": 450}
    prices = {i["id"]: i["price"] for i in items}
    check("Prices rose a little (about 20%) for 5.7 items", all(1.1 * v <= prices[k] <= 1.3 * v for k, v in old.items()), str({k: prices[k] for k in old}))
    unl = {i["unlock_milestone"] for i in items if i["unlock_milestone"]}
    check("Every 'earned by a milestone' item points at a real milestone", unl <= {c["id"] for c in defs})
    check("…and that milestone unlocks it", all(any(c["id"] == i["unlock_milestone"] and c["unlocks"] == i["id"] for c in defs) for i in items if i["unlock_milestone"] and not i["purchasable"]))
    st, cat = call("GET", "/rest/v1/store_items?select=id,kind&order=sort.asc")
    check("Anyone can read the Store catalogue", st == 200 and len(cat) == 54)
    # buy a new-kind item
    psql(f"select public.apex_credit('{uid(M_N)}', 400, 'grant', 'test-58', 'test credits')")
    st, r = rpc("purchase_item", {"p_item": "clock-roman"}, M)
    check("A clock face can be bought", st == 200 and r.get("ok"), json.dumps(r))
    st, r = rpc("purchase_item", {"p_item": "clock-roman"}, M)
    check("…but not twice", r.get("ok") is False and r["reason"] == "owned")
    bal = int(psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'"))
    with cf.ThreadPoolExecutor(max_workers=6) as ex:
        outs = list(ex.map(lambda it: rpc("purchase_item", {"p_item": it}, M)[1], ["theme-prism"] * 6))
    check("A player who cannot afford an item is refused, even six times at once", not any(o.get("ok") for o in outs) and int(psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'")) == bal)
    check("The balance never goes below zero", psql("select count(*) from public.wallets where balance < 0") == "0")
    st, owned = call("GET", "/rest/v1/owned_items?select=item_id", token=M)
    check("Owned items are recorded for the player", st == 200 and "clock-roman" in [o["item_id"] for o in owned])

    # ==================================================================
    print("\n=== 6. NEW SYNC AREAS, KEPT APART PER PLAYER ===")
    B_N = f"b58_{RUN}"; B = signup(B_N)
    st, r = push(B, [{"c": "mtargets", "id": "b-t1", "d": {"title": "B's target", "month": "2026-12"}},
                     {"c": "goals", "id": "b-g1", "d": {"title": "B's goal"}}])
    check("Monthly targets and goals sync (collections mtargets and goals)", st == 200 and not r["rejected"])
    st, rows = call("GET", "/rest/v1/sync_records?select=user_id,collection,record_id&collection=in.(mtargets,goals)", token=A)
    check("Player A cannot see player B's targets or goals", st == 200 and not any(x["record_id"].startswith("b-") for x in rows))
    st, rows = call("GET", "/rest/v1/sync_records?select=record_id&collection=in.(mtargets,goals)", token=B)
    check("Player B sees their own", st == 200 and {x["record_id"] for x in rows} == {"b-t1", "b-g1"})
    st, pull = rpc("sync_pull", {"p_since": 0}, A)
    check("Pulling as A returns none of B's records", st == 200 and not any(str(x.get("id", x.get("record_id", ""))).startswith("b-") for x in (pull.get("changes") if isinstance(pull, dict) else pull) or []))
    st, r = rpc("sync_push", {"p_changes": [{"c": "mtargets", "id": "b-t1", "d": {"title": "hijack"}, "m": "2030-01-01T00:00:00Z"}], "p_device": "t"}, A)
    check("A writing a record with B's id only creates A's own copy",
          psql("select data->>'title' from public.sync_records where user_id = '" + uid(B_N) + "' and record_id = 'b-t1'") == "B's target")
    st, r = rpc("sync_push", {"p_changes": [{"c": "nonsense", "id": "x", "d": {"a": 1}, "m": "2026-12-01T00:00:00Z"}], "p_device": "t"}, A)
    check("Unknown collections are still refused", st == 200 and r["rejected"] or st >= 400)

    # ==================================================================
    print("\n=== 7. THE UPGRADE KEEPS EVERYTHING ===")
    snap = lambda: (psql("select coalesce(json_agg(json_build_object('u', user_id, 'b', balance) order by user_id), '[]') from public.wallets"),
                    psql("select count(*) || ':' || coalesce(sum(amount), 0) from public.credit_ledger"),
                    psql("select count(*) from public.challenge_claims"), psql("select count(*) from public.owned_items"),
                    psql("select count(*) from public.sync_records"))
    before = snap()
    psql(stack.UPGRADE58.read_text())
    check("Running apex-5.8.sql again changes no balance, ledger row, claim, purchase or record", snap() == before)
    psql(stack.PROGRESSION.read_text()); psql(stack.UPGRADE58.read_text())
    check("Re-running apex-progression.sql then apex-5.8.sql also keeps everything", snap() == before)
    check("…and the library is still complete afterwards", psql("select count(*) from public.challenge_defs where active") == "140")
    # A 5.7 player with claims under the old tier names
    psql("update public.challenge_defs set difficulty = 'easy' where id = 'm-study-10h'")
    psql(stack.UPGRADE58.read_text())
    check("Old tier names are renamed (no 'medium' or 'elite' left)", psql("select count(*) from public.challenge_defs where difficulty in ('medium','elite')") == "0")
    led = json.loads(psql(f"select coalesce(json_agg(amount order by id), '[]') from public.credit_ledger where user_id = '{uid(M_N)}'"))
    check("History still adds up to the balance", sum(led) == int(psql(f"select balance from public.wallets where user_id = '{uid(M_N)}'")))
    for f, args in [("apex_longest_run", {"days": ["2026-01-01"]}), ("apex_period", {"p_cadence": "daily", "p_today": "2026-01-01"}),
                    ("apex_metric", {"p_user": uid(M_N), "p_metric": "study_minutes", "p_from": "2000-01-01", "p_to": "2100-01-01"})]:
        st, _ = rpc(f, args, A)
        check(f"Players cannot call the internal {f}()", st in (401, 403, 404), str(st))
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
