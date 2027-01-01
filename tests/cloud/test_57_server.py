"""APEX 5.7 Part 1 — the rewards repair on the server, against the real local
stack (stack.py).     python3 tests/cloud/test_57_server.py"""
import datetime as dt, json, sys, uuid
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
RUN = uuid.uuid4().hex[:6]
PW = "Passw0rd!long"
def signup(name, key=None):
    st, b = call("POST", "/auth/v1/signup", {"email": f"{name}@apex.test", "password": PW, "data": {"username": name}}, key=key)
    return b["access_token"]
def rpc(name, args=None, tok=None, key=None): return call("POST", f"/rest/v1/rpc/{name}", args or {}, token=tok, key=key)
def push(tok, changes):
    st, r = rpc("sync_push", {"p_changes": [{"m": "2026-12-01T00:00:00Z", **c} for c in changes], "p_device": "t"}, tok)
    assert st == 200 and not r["rejected"], r
def prog(tok): return rpc("my_progression", {"p_tz": TZ}, tok)
def claim(tok, cid): return rpc("claim_challenge", {"p_id": cid, "p_tz": TZ}, tok)[1]
def uid(name): return psql(f"select user_id from public.profiles where username = '{name}'")
def metric(name, m, frm=None, to=None):
    return float(psql(f"select public.apex_metric('{uid(name)}', '{m}', '{frm or TODAY}', '{to or TODAY}')"))

s = stack.Stack().start()
try:
    # ==================================================================
    print("\n=== 1. ONE BAD RECORD CAN NO LONGER STOP THE REWARDS PAGE ===")
    try:
        psql("select case when '2026-02-30' ~ '^\\d{4}-\\d{2}-\\d{2}$' then '2026-02-30'::date end")
        old_fails = False
    except RuntimeError as e:
        old_fails = "out of range" in str(e)
    check("The 5.6 date reader raised an error for an impossible date (the failure being fixed)", old_fails)
    try:
        psql("select ('maybe')::boolean"); old_flag2 = False
    except RuntimeError: old_flag2 = True
    check("The 5.6 habit reader raised an error for a flag it could not read", old_flag2)

    BAD = f"bad_{RUN}"; T = signup(BAD)
    push(T, [
        {"c": "study", "id": "b1", "d": {"subject": "Maths", "minutes": 90, "date": "2026-02-30", "type": "Learning"}},
        {"c": "study", "id": "b2", "d": {"subject": "Maths", "minutes": "a lot", "date": str(TODAY), "type": "Learning"}},
        {"c": "study", "id": "b3", "d": {"subject": "Physics", "minutes": 75, "date": str(TODAY), "type": "Learning"}},
        {"c": "study", "id": "b4", "d": ["not", "an", "object"]},
        {"c": "habitLogs", "id": "h1", "d": {"habitId": "x", "date": str(TODAY), "completed": "maybe"}},
        {"c": "habitLogs", "id": "h2", "d": {"habitId": "y", "date": str(TODAY), "completed": True}},
        {"c": "fitness", "id": "f1", "d": {"kind": "endurance", "activity": "Running", "distance": "far", "minutes": 30, "date": str(TODAY)}},
        {"c": "fitness", "id": "f2", "d": {"kind": "strength", "exercise": "Squats", "totalReps": 20, "date": "13/12/2026"}},
        {"c": "testScores", "id": "t1", "d": {"subject": "Maths", "name": "U1", "marks": "x", "max": 50, "date": str(TODAY)}},
        {"c": "tasks", "id": "k1", "d": {"text": "a", "completed": True, "doneDay": "someday"}},
        {"c": "doc", "id": "apexXPState", "d": {"totalXP": "lots", "awarded": {}}},
    ])
    st, p = prog(T)
    check("my_progression answers despite malformed records", st == 200 and "balance" in p, f"{st} {str(p)[:160]}")
    check("…with every challenge present (5.8 counts)", st == 200 and len(p["daily"]) >= 9 and len(p["weekly"]) >= 12 and len(p["monthly"]) == 32 and len(p["milestones"]) == 49)
    check("Bad values count as missing; good ones still count (75 study minutes today)", metric(BAD, "study_minutes") == 75)
    check("A habit flag that cannot be read counts as not done", metric(BAD, "habit_checkins") == 1)
    check("An unreadable EXP total counts as level 1", st == 200 and p["level"] == 1)
    check("Nothing is marked unmeasured", st == 200 and not any(c.get("unmeasured") for c in p["daily"] + p["weekly"] + p["milestones"]))
    st, g = rpc("claim_starting_grant", {"p_tz": TZ}, T)
    check("The starting grant also works with malformed records", st == 200 and g["ok"], str(g)[:120])

    # ==================================================================
    print("\n=== 2. TESTS EARN CREDITS ===")
    N = f"tt_{RUN}"; A = signup(N)
    push(A, [
        {"c": "testScores", "id": "a1", "d": {"subject": "Physics", "name": "Unit 3", "marks": 38, "max": 50, "date": str(TODAY)}},
        {"c": "testScores", "id": "a2", "d": {"subject": "physics ", "name": "unit 3", "marks": 38, "max": 50, "date": str(TODAY)}},   # same paper saved twice
        {"c": "testScores", "id": "a3", "d": {"subject": "Chemistry", "name": "Prelim 1", "marks": 61, "max": 80, "date": str(TODAY)}},
        {"c": "testScores", "id": "a4", "d": {"subject": "Maths", "name": "Old", "marks": 40, "max": 0, "date": str(TODAY)}},          # no maximum: not counted
    ])
    check("The same paper saved twice counts once (2 tests, not 3)", metric(N, "tests_logged") == 2)
    check("Tests in different subjects are counted (2)", metric(N, "test_subjects") == 2)
    wk = next(c for c in prog(A)[1]["weekly"] if c["domain"] == "tests")
    check("This week's tests challenge shows real progress and is claimable", wk["claimable"] and wk["value"] >= wk["target"], json.dumps(wk)[:140])
    r = claim(A, wk["id"])
    check("Claiming the tests challenge pays its reward", r.get("ok") and r["reward"] == wk["reward"], json.dumps(r))
    r2 = claim(A, wk["id"])
    check("Claiming it again pays nothing", r2.get("ok") is False and r2["reason"] == "already_claimed")
    push(A, [{"c": "testScores", "id": f"x{i}", "d": {"subject": "Maths", "name": f"Q{i}", "marks": 5, "max": 10, "date": str(TODAY)}} for i in range(20)])
    r3 = claim(A, wk["id"])
    check("Logging 20 more tests still cannot pay the same week twice", r3.get("ok") is False)
    m = next(c for c in prog(A)[1]["milestones"] if c["id"] == "m-tests-10")
    check("The Ten tests milestone counts lifetime tests", m["value"] >= 10 and m["claimable"])

    # ==================================================================
    print("\n=== 3. TASKS EARN CREDITS ===")
    K = f"tk_{RUN}"; B = signup(K)
    yday = TODAY - dt.timedelta(days=1)
    push(B, [
        {"c": "tasks", "id": "k1", "d": {"text": "a", "completed": True, "day": str(yday), "doneDay": str(TODAY)}},
        {"c": "tasks", "id": "k2", "d": {"text": "b", "completed": True, "day": str(TODAY), "doneDay": str(TODAY)}},
        {"c": "tasks", "id": "k3", "d": {"text": "c", "completed": True, "day": str(TODAY), "doneDay": str(TODAY)}},
        {"c": "tasks", "id": "k4", "d": {"text": "d", "completed": True, "day": str(TODAY)}},                         # ticked before 5.7: no day
        {"c": "tasks", "id": "k5", "d": {"text": "e", "completed": False, "day": str(TODAY), "doneDay": str(TODAY)}},  # unticked
        {"c": "tasks", "id": "k6", "d": {"text": "f", "completed": True, "day": str(yday), "doneDay": str(yday)}},
    ])
    check("Tasks count on the day they were ticked off (3 today)", metric(K, "tasks_done") == 3)
    check("…and only ticked tasks count", metric(K, "tasks_done", yday, TODAY) == 4)
    check("Task days are counted (2 days this week or earlier)", metric(K, "task_days", yday, TODAY) == 2)
    # 5.8: Task Control is removed. Tasks are still measured (history), but no task challenge is offered or paid.
    pb = prog(B)[1]
    check("5.8: no task challenge is offered any more", not any(c["domain"] == "tasks" for c in pb["daily"] + pb["weekly"] + pb["monthly"] + pb["milestones"]))
    r = claim(B, "d-tasks-3"); check("5.8: a task challenge cannot be claimed", r.get("ok") is False)

    # ==================================================================
    print("\n=== 4. AUDIT, RE-RUNNING, AND SEPARATION ===")
    for name, tok in [(N, A), (K, B), (BAD, T)]:
        led = json.loads(psql(f"select coalesce(json_agg(amount order by id), '[]') from public.credit_ledger where user_id = '{uid(name)}'"))
        bal = int(psql(f"select balance from public.wallets where user_id = '{uid(name)}'"))
        last = psql(f"select balance_after from public.credit_ledger where user_id = '{uid(name)}' order by id desc limit 1")
        check(f"History adds up to the balance ({name[:2]})", sum(led) == bal and (not last or int(last) == bal), f"{sum(led)} vs {bal}")
    before = {n: psql(f"select balance from public.wallets where user_id = '{uid(n)}'") for n in (N, K, BAD)}
    claims_before = psql("select count(*) from public.challenge_claims")
    psql(stack.PROGRESSION.read_text()); psql(stack.UPGRADE58.read_text())      # 5.8: always followed by apex-5.8.sql
    after = {n: psql(f"select balance from public.wallets where user_id = '{uid(n)}'") for n in (N, K, BAD)}
    check("Re-running apex-progression.sql changes no balance", before == after)
    check("…and keeps every claim", psql("select count(*) from public.challenge_claims") == claims_before)
    check("…and the areas are still allowed (5.8: study, tests, fitness, habits, planning, level)", psql("select count(distinct domain) from public.challenge_defs where active") == "6")
    st, r = call("GET", "/rest/v1/challenge_claims?select=user_id", token=A)
    check("A player sees only their own claims", st == 200 and {x["user_id"] for x in r} == {uid(N)})
    for f in ["apex_num", "apex_flag", "apex_day", "apex_metric"]:
        args = {"apex_num": {"t": "1"}, "apex_flag": {"t": "1"}, "apex_day": {"t": "2026-01-01"},
                "apex_metric": {"p_user": uid(K), "p_metric": "tasks_done", "p_from": "2000-01-01", "p_to": "2100-01-01"}}[f]
        st, _ = rpc(f, args, A)
        check(f"Players cannot call the internal {f}()", st in (401, 403, 404), str(st))

    # ==================================================================
    print("\n=== 5. NEWER SUPABASE KEYS (sb_publishable_…) ===")
    PK = stack.PUBLISHABLE_KEY
    st, items = call("GET", "/rest/v1/store_items?select=id", key=PK)
    check("The Store loads with the publishable key alone", st == 200 and len(items) == 54, str(st))
    st, _ = call("GET", "/rest/v1/store_items?select=id", key=PK, headers={"Authorization": "Bearer " + PK})
    check("The test server is strict: a publishable key as a bearer token is refused", st == 401)
    st, p = rpc("my_progression", {"p_tz": TZ}, A, key=PK)
    check("A signed-in player's rewards load with the publishable key", st == 200 and "balance" in p)
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
