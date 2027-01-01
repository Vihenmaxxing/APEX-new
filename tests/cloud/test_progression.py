"""APEX 5.6 Part 3 — Apex Credits, challenges and the Store, against the
real local stack (stack.py).   python3 tests/cloud/test_progression.py"""
import datetime as dt, json, sys, threading, uuid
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
MONDAY = TODAY - dt.timedelta(days=TODAY.weekday())
RUN = uuid.uuid4().hex[:6]
PW = "Passw0rd!long"
def signup(name):
    st, b = call("POST", "/auth/v1/signup", {"email": f"{name}@apex.test", "password": PW, "data": {"username": name}})
    return b["access_token"]
def rpc(name, args=None, tok=None): return call("POST", f"/rest/v1/rpc/{name}", args or {}, token=tok)
def push(tok, changes):
    st, r = rpc("sync_push", {"p_changes": [{"m": "2026-12-01T00:00:00Z", **c} for c in changes], "p_device": "t"}, tok)
    assert st == 200 and not r["rejected"], r
def study(i, minutes, type_="Learning", subject="Maths", day=TODAY):
    return {"c": "study", "id": f"s{i}", "d": {"subject": subject, "chapter": "x", "minutes": minutes, "date": str(day), "type": type_}}
def prog(tok): return rpc("my_progression", {"p_tz": TZ}, tok)[1]
def claim(tok, cid): return rpc("claim_challenge", {"p_id": cid, "p_tz": TZ}, tok)[1]
def uid(name): return psql(f"select user_id from public.profiles where username = '{name}'")

s = stack.Stack().start()
try:
    A_NAME, B_NAME = f"pa_{RUN}", f"pb_{RUN}"
    A, B = signup(A_NAME), signup(B_NAME)

    # ==================================================================
    print("\n=== 1. NOBODY CAN EDIT CREDITS DIRECTLY ===")
    p = prog(A)
    check("New player starts at 0 credits", p["balance"] == 0 and p["ledger"] == [])
    for table, body in [("wallets", {"user_id": uid(A_NAME), "balance": 99999}),
                        ("credit_ledger", {"user_id": uid(A_NAME), "amount": 500, "balance_after": 500, "kind": "grant", "ref": "x"}),
                        ("owned_items", {"user_id": uid(A_NAME), "item_id": "theme-ocean", "how": "purchase"}),
                        ("challenge_claims", {"user_id": uid(A_NAME), "challenge_id": "m-study-10h", "period": "all", "value": 1, "reward": 30})]:
        st, _ = call("POST", f"/rest/v1/{table}", body, token=A)
        check(f"Direct insert into {table} refused", st >= 400, str(st))
    st, _ = call("PATCH", f"/rest/v1/wallets?user_id=eq.{uid(A_NAME)}", {"balance": 99999}, token=A)
    check("Direct balance update refused", st >= 400 and prog(A)["balance"] == 0, str(st))
    st, _ = rpc("apex_credit", {"p_user": uid(A_NAME), "p_amount": 1000, "p_kind": "grant", "p_ref": "hack", "p_note": "x"}, A)
    check("The internal crediting function cannot be called by players", st >= 400, str(st))
    st, _ = rpc("apex_metric", {"p_user": uid(B_NAME), "p_metric": "study_minutes", "p_from": "1900-01-01", "p_to": "2100-01-01"}, A)
    check("Players cannot measure another player's records", st >= 400, str(st))
    st, r = call("GET", "/rest/v1/store_items?select=id,price")
    check("Anyone can browse the Store catalogue", st == 200 and len(r) >= 19)
    st, r = call("GET", "/rest/v1/credit_ledger?select=*")
    check("Signed-out users see no credit history", st >= 400 or r == [])

    # ==================================================================
    print("\n=== 2. ROTATION ===")
    # 5.8: one challenge per area AND tier rotates in each day and week; no task challenges.
    pairs = lambda lst: [(c["domain"], c["difficulty"]) for c in lst]
    check("Today: one challenge per area and tier (5.8), no task challenges", len(set(pairs(p["daily"]))) == len(p["daily"]) >= 9 and {c["domain"] for c in p["daily"]} == {"study", "tests", "fitness", "habits"}, str([c["id"] for c in p["daily"]]))
    check("This week: one per area and tier (5.8), including planning", len(set(pairs(p["weekly"]))) == len(p["weekly"]) >= 12 and {c["domain"] for c in p["weekly"]} == {"study", "tests", "fitness", "habits", "planning"})
    check("Milestones listed (49 in 5.8)", len(p["milestones"]) == 49)
    check("Today's date is the player's local date", p["today"] == str(TODAY), p["today"])
    days = {psql(f"select string_agg(x, ',' order by x) from public.apex_rotation('daily', '{TODAY + dt.timedelta(days=i)}') x") for i in range(14)}
    check("The daily rotation changes from day to day", len(days) > 3, f"{len(days)} different sets in 14 days")
    check("Everyone gets the same rotation", sorted(c["id"] for c in prog(B)["daily"]) == sorted(c["id"] for c in p["daily"]))

    # ==================================================================
    print("\n=== 3. CHALLENGES PAY ONLY WHEN DONE, AND ONLY ONCE ===")
    r = claim(A, "m-study-10h")
    check("A challenge that is not done cannot be claimed", r["ok"] is False and r["reason"] == "not_done")
    push(A, [study(1, 300), study(2, 200, "Paper Solving", "Physics"), study(3, 400, "Test")])
    m = next(c for c in prog(A)["milestones"] if c["id"] == "m-study-10h")
    check("Test sessions do not count as study time (500 of 600 minutes)", m["value"] == 500 and not m["claimable"], json.dumps(m)[:120])
    push(A, [study(4, 100, "Revision")])
    m = next(c for c in prog(A)["milestones"] if c["id"] == "m-study-10h")
    check("Progress reaches the target and becomes claimable", m["value"] == 600 and m["claimable"])
    r = claim(A, "m-study-10h")
    check("Claiming pays the reward", r["ok"] and r["reward"] == 30 and r["balance"] == 30, json.dumps(r))
    r = claim(A, "m-study-10h")
    check("Claiming again pays nothing", r["ok"] is False and r["reason"] == "already_claimed" and prog(A)["balance"] == 30)

    # Two devices claiming at the same moment
    push(A, [study(i, 900, subject="Chemistry") for i in range(50, 54)])      # 600 + 4 × 900 = 4,200 min
    results = []
    def race(): results.append(claim(A, "m-study-50h"))
    ths = [threading.Thread(target=race) for _ in range(6)]
    [t.start() for t in ths]; [t.join() for t in ths]
    wins = [r for r in results if r.get("ok")]
    bal = prog(A)["balance"]
    check("Six simultaneous claims of one milestone pay exactly once", len(wins) == 1 and bal == 130 and all(r.get("reason") == "already_claimed" for r in results if not r.get("ok")), f"{len(wins)} paid, balance {bal}")
    check("A milestone with an unlock gives the item", "analytics-study" in [o["id"] for o in prog(A)["owned"]])

    daily_study = next(c for c in prog(A)["daily"] if c["domain"] == "study")
    not_today = psql(f"select id from public.challenge_defs where cadence='daily' and domain='study' and id <> '{daily_study['id']}' limit 1")
    r = claim(A, not_today)
    check("A daily challenge that is not in today's rotation cannot be claimed", r["reason"] == "not_active", json.dumps(r))
    push(A, [study(6, 200, "Paper Solving", "Maths"), study(7, 200, "Revision", "Physics")])
    dv = next(c for c in prog(A)["daily"] if c["domain"] == "study")
    r = claim(A, dv["id"])
    check(f"Today's study challenge ({dv['id']}) pays once done", r["ok"] and r["reward"] == dv["reward"], json.dumps(r))
    yesterday = TODAY - dt.timedelta(days=1)
    st, B_prog = 200, prog(B)
    push(B, [study(1, 900, day=yesterday)])
    dvb = next(c for c in prog(B)["daily"] if c["domain"] == "study")
    check("Yesterday's sessions don't count towards today's challenge", dvb["value"] == 0 or dvb["id"] in ("d-paper-1", "d-revision-1", "d-subjects-2") and dvb["value"] == 0, json.dumps(dvb)[:100])

    # ==================================================================
    print("\n=== 4. CAPS ON MADE-UP OR UNSAFE ENTRIES ===")
    C_NAME = f"pc_{RUN}"; C = signup(C_NAME)
    push(C, [study(1, 99999)])
    m = next(c for c in prog(C)["milestones"] if c["id"] == "m-study-10h")
    check("A single absurd study session counts at most 16 hours", m["value"] == 960, json.dumps(m)[:100])
    v = float(psql(f"select public.apex_metric('{uid(C_NAME)}', 'study_minutes', '1900-01-01', '2100-01-01')"))
    check("…measured value is clamped to 960 minutes", v == 960, str(v))
    push(C, [{"c": "fitness", "id": "r1", "d": {"kind": "endurance", "activity": "Running", "distance": 500, "minutes": 60, "date": str(TODAY)}}])
    v = float(psql(f"select public.apex_metric('{uid(C_NAME)}', 'run_km', '1900-01-01', '2100-01-01')"))
    check("A single absurd run counts at most 60 km", v == 60, str(v))
    push(C, [{"c": "fitness", "id": "f1", "d": {"kind": "football", "minutes": 900, "date": str(TODAY)}}])
    v = float(psql(f"select public.apex_metric('{uid(C_NAME)}', 'football_minutes', '1900-01-01', '2100-01-01')"))
    check("A single football session counts at most 150 minutes", v == 150, str(v))
    push(C, [{"c": "study", "id": "bad1", "d": {"subject": "X", "minutes": "lots", "date": str(TODAY), "type": "Learning"}},
             {"c": "study", "id": "bad2", "d": {"subject": "X", "minutes": 50, "date": "tomorrow", "type": "Learning"}}])
    v = float(psql(f"select public.apex_metric('{uid(C_NAME)}', 'study_minutes', '1900-01-01', '2100-01-01')"))
    check("Malformed minutes or dates are ignored, not errors", v == 960, str(v))
    rest_week = next((c for c in prog(C)["weekly"] if c["domain"] == "fitness"), None)
    wf = json.loads(psql("select json_agg(json_build_object('m', metric, 't', target)) from public.challenge_defs where cadence='weekly' and domain='fitness' and active"))
    check("Weekly fitness challenges stay modest (no more than 4 days, 12 km or 2 h of football)",
          all((x["m"] == "football_minutes" and float(x["t"]) <= 120) or (x["m"] != "football_minutes" and float(x["t"]) <= 12) for x in wf), str(wf))
    check("Recovery challenges reward logged rest days", int(psql("select count(*) from public.challenge_defs where metric = 'rest_days' and active")) >= 2)

    # ==================================================================
    print("\n=== 5. STARTING GRANT FROM PAST HISTORY ===")
    D_NAME = f"pd_{RUN}"; D = signup(D_NAME)
    old = TODAY - dt.timedelta(days=200)
    push(D, [study(i, 600, day=old) for i in range(10)] +                                   # 100 h
            [{"c": "fitness", "id": f"w{i}", "d": {"kind": "strength", "exercise": "Push-ups", "sets": [10], "date": str(old)}} for i in range(20)] +
            [{"c": "doc", "id": "apexXPState", "d": {"totalXP": 1250}}])                    # level 6
    r = rpc("claim_starting_grant", {"p_tz": TZ}, D)[1]
    # 100 h × 2 = 200 ; 20 workouts × 3 = 60 ; (6 − 1) × 15 = 75  → 335
    check("Grant follows the formula (200 + 60 + 75 = 335)", r["ok"] and r["amount"] == 335 and r["from"]["level"] == 6, json.dumps(r))
    r2 = rpc("claim_starting_grant", {"p_tz": TZ}, D)[1]
    check("The grant is paid once only", r2["ok"] is False and prog(D)["balance"] == 335)
    res = []
    E_NAME = f"pe_{RUN}"; E = signup(E_NAME)
    push(E, [study(i, 960, day=old) for i in range(300)] +
            [{"c": "fitness", "id": f"w{i}", "d": {"kind": "strength", "exercise": "Squats", "sets": [5], "date": str(old)}} for i in range(100)] +
            [{"c": "doc", "id": "apexXPState", "d": {"totalXP": 999999}}])           # 300 + 200 + 200 = 700 before the cap
    ths = [threading.Thread(target=lambda: res.append(rpc("claim_starting_grant", {"p_tz": TZ}, E)[1])) for _ in range(5)]
    [t.start() for t in ths]; [t.join() for t in ths]
    check("Simultaneous grant claims pay once", sum(1 for r in res if r.get("ok")) == 1)
    check("The grant is capped at 600", prog(E)["balance"] == 600, str(prog(E)["balance"]))
    F = signup(f"pf_{RUN}")
    r = rpc("claim_starting_grant", {"p_tz": TZ}, F)[1]
    check("A brand-new player's grant is 0 and is not paid again later", r["ok"] and r["amount"] == 0 and rpc("claim_starting_grant", {"p_tz": TZ}, F)[1]["ok"] is False)

    # ==================================================================
    print("\n=== 6. THE STORE ===")
    buy = lambda tok, item: rpc("purchase_item", {"p_item": item}, tok)[1]
    r = buy(F, "theme-ocean")
    check("Not enough credits: refused, nothing changes", r["ok"] is False and r["reason"] == "insufficient" and prog(F)["balance"] == 0)
    r = buy(D, "theme-ocean")
    check("A purchase takes the price (180 in 5.8) and gives the item", r["ok"] and r["balance"] == 155 and "theme-ocean" in [o["id"] for o in prog(D)["owned"]], json.dumps(r))
    r = buy(D, "theme-ocean")
    check("An owned item cannot be bought again", r["ok"] is False and r["reason"] == "owned" and prog(D)["balance"] == 155)
    r = buy(D, "theme-midnight-gold")
    check("Level-only items cannot be bought", r["reason"] == "not_for_sale")
    r = buy(D, "no-such-item")
    check("Unknown items are refused", r["reason"] == "unknown")
    res = []
    ths = [threading.Thread(target=lambda it=it: res.append(buy(D, it))) for it in ["accent-coral", "style-rounded", "frame-steel", "badge-scholar"]]
    [t.start() for t in ths]; [t.join() for t in ths]
    bal = prog(D)["balance"]
    check("Simultaneous purchases can never overspend (155 credits buys only one 120–150 item)", sum(1 for r in res if r.get("ok")) == 1 and bal >= 0, f"bought {sum(1 for r in res if r.get('ok'))}, balance {bal}")
    lg = prog(D)["ledger"]
    check("Every gain and spend is in the history with the balance after it", [x["kind"] for x in lg][-1] == "grant" and all(x["balance"] >= 0 for x in lg))
    total = int(psql(f"select coalesce(sum(amount),0) from public.credit_ledger where user_id = '{uid(D_NAME)}'"))
    check("The history adds up to the balance", total == bal, f"{total} vs {bal}")
    owned_ids = [o["id"] for o in prog(D)["owned"]]
    check("Level 6 automatically unlocks the level-5 reward (Arctic)", "theme-arctic" in owned_ids and "theme-midnight-gold" not in owned_ids, str(owned_ids))

    # ==================================================================
    print("\n=== 7. PRIVACY AND TIMEZONES ===")
    st, r = call("GET", "/rest/v1/credit_ledger?select=user_id", token=D)
    check("A player sees only their own credit history", st == 200 and {x["user_id"] for x in r} == {uid(D_NAME)})
    st, r = call("GET", "/rest/v1/owned_items?select=user_id", token=D)
    check("A player sees only their own items", {x["user_id"] for x in r} == {uid(D_NAME)})
    p = rpc("my_progression", {"p_tz": "Not/AZone"}, D)[1]
    check("An invalid timezone falls back to UTC instead of failing", p["today"] == str(dt.datetime.now(dt.timezone.utc).date()))
    check("Re-running the progression file keeps everything", (psql(stack.PROGRESSION.read_text()) or True) and prog(D)["balance"] == bal)
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
