"""APEX 5.6 — database, security and auth tests against a real local stack
(PostgreSQL 16 + Supabase Auth + PostgREST). See stack.py.

    python3 tests/cloud/test_database.py
"""
import json, re, sys, time, uuid
sys.path.insert(0, __import__("os").path.dirname(__file__))
import stack
from stack import call, psql, ANON_KEY, SERVICE_KEY

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))

RUN = uuid.uuid4().hex[:6]
def uname(base): return f"{base}_{RUN}"[:20]
def signup(username, email=None, password="Passw0rd!long"):
    email = email or f"{username.lower()}@apex.test"
    return call("POST", "/auth/v1/signup", {"email": email, "password": password, "data": {"username": username}})
def login_email(email, password="Passw0rd!long"):
    return call("POST", "/auth/v1/token?grant_type=password", {"email": email, "password": password})
def rpc(name, args=None, token=None, key=None): return call("POST", f"/rest/v1/rpc/{name}", args or {}, token=token, key=key)

s = stack.Stack().start()
try:
    # ==================================================================
    print("\n=== 1. ACCOUNTS AND PLAYER IDS ===")
    ua, ub = uname("alpha"), uname("bravo")
    st, a = signup(ua); A = a.get("access_token")
    st2, b = signup(ub); B = b.get("access_token")
    check("Sign-up through Supabase Auth succeeds", st == 200 and A and B, str(st))
    _, pa = rpc("my_profile", token=A); _, pb = rpc("my_profile", token=B)
    check("A profile is created with the chosen username", pa.get("username") == ua, json.dumps(pa))
    check("Player ID is 10 digits, first digit not 0", bool(re.fullmatch(r"[1-9][0-9]{9}", pa.get("player_id", ""))), pa.get("player_id"))
    check("Two players get different Player IDs", pa["player_id"] != pb["player_id"])
    st, dup = signup(ua.upper(), email=f"other_{RUN}@apex.test")
    check("Same username with different capitals is refused", st >= 400, str(st))
    check("…and no account is left behind", psql(f"select count(*) from auth.users where email = 'other_{RUN}@apex.test'") == "0")
    for bad, why in [("ab", "too short"), ("has space", "space"), ("admin", "reserved"), ("x" * 21, "too long")]:
        st, _ = signup(bad, email=f"bad{abs(hash(bad))}_{RUN}@apex.test")
        check(f"Invalid username refused ({why})", st >= 400, str(st))
    _, av = rpc("username_available", {"p_username": ua.lower()})
    _, av2 = rpc("username_available", {"p_username": uname("free")})
    check("Username availability check", av["available"] is False and av2["available"] is True, json.dumps(av))

    # Player ID collision: make the generator return an existing ID first.
    # Sequences are not rolled back with a failed insert, so this generator
    # really does hand out the colliding id twice before a free one.
    import random
    while True:
        FREE_ID = str(random.randint(1000000000, 9999999999))
        if psql(f"select count(*) from public.profiles where player_id = '{FREE_ID}'") == "0": break
    psql(f"""create sequence if not exists public._t_seq; select setval('public._t_seq', 1, false);
             create or replace function public.apex_random_player_id() returns text language plpgsql set search_path = '' as $$
             declare n bigint := nextval('public._t_seq'); begin
             return case when n <= 2 then '{pa["player_id"]}' when n = 3 then '{FREE_ID}' else '1999999999' end; end $$;""")
    uc = uname("coll"); st, c = signup(uc)
    _, pc = rpc("my_profile", token=c.get("access_token"))
    check("Player ID collision is retried until a free ID is found", st == 200 and pc.get("player_id") == FREE_ID, json.dumps(pc))
    psql(stack.SCHEMA.read_text())    # restores the real generator (and proves the schema re-runs cleanly)
    psql("drop sequence public._t_seq;")
    ids = psql("select count(*), count(distinct player_id) from public.profiles").split("|")
    check("All Player IDs in the database are unique", ids[0] == ids[1], "|".join(ids))
    check("Schema can be applied again without errors", True)

    # ==================================================================
    print("\n=== 2. USERNAME LOGIN ===")
    _, r = rpc("login_email_for_username", {"p_username": ua.upper(), "p_password": "Passw0rd!long"})
    check("Correct username + password returns the email (case-insensitive)", r.get("ok") and r.get("email") == f"{ua.lower()}@apex.test", json.dumps(r))
    st, tok = login_email(r["email"])
    check("…and that email signs in", st == 200 and tok.get("access_token"))
    _, r = rpc("login_email_for_username", {"p_username": ua, "p_password": "wrong-password"})
    check("Wrong password reveals no email", r.get("ok") is False and "email" not in r, json.dumps(r))
    _, r2 = rpc("login_email_for_username", {"p_username": uname("nobody"), "p_password": "whatever123"})
    check("Unknown username gives the same answer as a wrong password", r2 == r, json.dumps(r2))
    t0 = time.time(); rpc("login_email_for_username", {"p_username": uname("nobody2"), "p_password": "x12345678"}); t_unknown = time.time() - t0
    t0 = time.time(); rpc("login_email_for_username", {"p_username": ub, "p_password": "x12345678"}); t_known = time.time() - t0
    check("Unknown and known usernames take similar time (bcrypt either way)", t_unknown > 0.02 and abs(t_unknown - t_known) < max(0.25, t_known), f"{t_unknown*1000:.0f} ms v {t_known*1000:.0f} ms")
    for _ in range(8): rpc("login_email_for_username", {"p_username": ub, "p_password": "wrong"})
    _, r = rpc("login_email_for_username", {"p_username": ub, "p_password": "Passw0rd!long"})
    check("8 wrong passwords lock the username for 15 minutes, even for the right one", r.get("error") == "locked" and r.get("retry_after_seconds", 0) > 800, json.dumps(r))
    psql(f"update public.login_attempts set window_start = now() - interval '16 minutes' where username_key = '{ub.lower()}'")
    _, r = rpc("login_email_for_username", {"p_username": ub, "p_password": "Passw0rd!long"})
    check("The lock expires after 15 minutes", r.get("ok") is True, json.dumps(r))
    st, r = call("GET", "/rest/v1/login_attempts?select=*", token=A)
    check("Login attempt records are not readable by players", st >= 400 or r == [], f"{st} {str(r)[:80]}")

    # ==================================================================
    print("\n=== 3. PASSWORD RESET BY EMAILED CODE ===")
    stack.MAILBOX.clear()
    st, _ = call("POST", "/auth/v1/recover", {"email": f"{ua.lower()}@apex.test"})
    time.sleep(1.0)
    mail = next((m for m in stack.MAILBOX if f"{ua.lower()}@apex.test" in m["to"]), None)
    code = re.search(r"\b(\d{6})\b", mail["data"]).group(1) if mail and re.search(r"\b(\d{6})\b", mail["data"]) else None
    check("Reset request sends an email with a 6-digit code", st == 200 and code, f"{st} code={code}")
    st, v = call("POST", "/auth/v1/verify", {"type": "recovery", "email": f"{ua.lower()}@apex.test", "token": code})
    check("The code verifies and opens a session", st == 200 and v.get("access_token"), str(st))
    st, _ = call("PUT", "/auth/v1/user", {"password": "N3w-Passw0rd!"}, token=v.get("access_token"))
    st2, _ = login_email(f"{ua.lower()}@apex.test", "N3w-Passw0rd!")
    st3, _ = login_email(f"{ua.lower()}@apex.test", "Passw0rd!long")
    check("New password works, old one no longer does", st == 200 and st2 == 200 and st3 == 400, f"{st} {st2} {st3}")
    _, r = rpc("login_email_for_username", {"p_username": ua, "p_password": "N3w-Passw0rd!"})
    check("Username login uses the new password", r.get("ok") is True)
    st, v = call("POST", "/auth/v1/verify", {"type": "recovery", "email": f"{ua.lower()}@apex.test", "token": code})
    check("A used code cannot be used again", st >= 400, str(st))
    _, tok = login_email(f"{ua.lower()}@apex.test", "N3w-Passw0rd!"); A = tok["access_token"]

    # ==================================================================
    print("\n=== 4. DATA SEPARATION (ROW LEVEL SECURITY) ===")
    _, pushed = rpc("sync_push", {"p_changes": [{"c": "tasks", "id": "t-a", "d": {"title": "A's secret"}, "m": "2026-12-01T10:00:00Z"}], "p_device": "devA"}, token=A)
    rpc("sync_push", {"p_changes": [{"c": "tasks", "id": "t-b", "d": {"title": "B's secret"}, "m": "2026-12-01T10:00:00Z"}], "p_device": "devB"}, token=B)
    rpc("backup_create", {"p_payload": {"x": "A backup"}, "p_checksum": "a1", "p_kind": "manual", "p_app_version": "5.6", "p_device": "devA"}, token=A)
    _, bb = rpc("backup_create", {"p_payload": {"x": "B backup"}, "p_checksum": "b1", "p_kind": "manual", "p_app_version": "5.6", "p_device": "devB"}, token=B)
    _, rows_a = call("GET", "/rest/v1/sync_records?select=record_id", token=A)
    _, prof_a = call("GET", "/rest/v1/profiles?select=username", token=A)
    _, bk_a = call("GET", "/rest/v1/cloud_backups?select=id", token=A)
    check("A reads only A's sync records", [r["record_id"] for r in rows_a] == ["t-a"], str(rows_a))
    check("A reads only A's profile", [p["username"] for p in prof_a] == [ua], str(prof_a))
    check("A reads only A's backups", len(bk_a) == 1)
    _, pull_a = rpc("sync_pull", {"p_since": 0}, token=A)
    check("sync_pull returns only A's records", [r["id"] for r in pull_a["rows"]] == ["t-a"])
    st, r = rpc("backup_get", {"p_id": bb["id"]}, token=A)
    check("A cannot open B's backup by id", st >= 400, f"{st} {str(r)[:60]}")
    st, r = call("GET", "/rest/v1/sync_records?select=*")
    check("Signed-out (anon) sees no sync records", st >= 400 or r == [], f"{st}")
    st, r = call("GET", "/rest/v1/profiles?select=*")
    check("Signed-out (anon) sees no profiles", st >= 400 or r == [], f"{st}")
    st, r = rpc("sync_push", {"p_changes": [], "p_device": "x"})
    check("Signed-out cannot push", st >= 400, str(st))
    st, r = call("POST", "/rest/v1/sync_records", {"user_id": pb and psql(f"select user_id from public.profiles where username='{ub}'"), "collection": "tasks", "record_id": "evil", "modified_at": "2026-12-01T00:00:00Z"}, token=A)
    check("Direct insert into sync_records is refused (even into another player's rows)", st >= 400, str(st))
    st, r = call("PATCH", "/rest/v1/sync_records?record_id=eq.t-a", {"data": {"title": "x"}}, token=A)
    check("Direct update of sync_records is refused", st >= 400, str(st))
    st, r = call("DELETE", "/rest/v1/sync_records?record_id=eq.t-a", token=A)
    check("Direct delete of sync_records is refused", st >= 400, str(st))
    st, r = call("PATCH", f"/rest/v1/profiles?username=eq.{ua}", {"player_id": "1111111111"}, token=A)
    check("A player cannot change their Player ID", st >= 400 and rpc("my_profile", token=A)[1]["player_id"] == pa["player_id"], str(st))
    st, r = call("DELETE", "/rest/v1/cloud_backups?kind=eq.manual", token=A)
    check("Direct delete of backups is refused", st >= 400, str(st))
    _, r = rpc("change_username", {"p_username": ub}, token=A)
    check("Cannot take another player's username", r.get("ok") is False)
    _, r = rpc("change_username", {"p_username": uname("alpha2")}, token=A)
    check("Can change own username", r.get("ok") is True and rpc("my_profile", token=A)[1]["username"] == uname("alpha2"))

    # ==================================================================
    print("\n=== 5. SYNC RULES ===")
    A_ID = psql(f"select user_id from public.profiles where player_id = '{pa['player_id']}'")
    def push(changes, tok=A, dev="devA"): return rpc("sync_push", {"p_changes": changes, "p_device": dev}, token=tok)[1]
    r = push([{"c": "fitness", "id": "f1", "d": {"v": 1}, "m": "2026-12-01T10:00:00Z"}])
    check("New record accepted", [x["id"] for x in r["applied"]] == ["f1"])
    r = push([{"c": "fitness", "id": "f1", "d": {"v": 2}, "m": "2026-12-01T11:00:00Z"}], dev="devB")
    check("Newer change replaces older", len(r["applied"]) == 1)
    r = push([{"c": "fitness", "id": "f1", "d": {"v": 0}, "m": "2026-12-01T09:00:00Z"}], dev="devC")
    check("Older change is NOT applied", not r["applied"] and len(r["stale"]) == 1)
    check("…and the server's newer copy is returned to the device", r["stale"][0]["d"] == {"v": 2}, json.dumps(r["stale"]))
    r = push([{"c": "fitness", "id": "f1", "d": {"v": 9}, "m": "2026-12-01T11:00:00Z"}], dev="devA")
    r2 = push([{"c": "fitness", "id": "f1", "d": {"v": 8}, "m": "2026-12-01T11:00:00Z"}], dev="devZ")
    stored = psql(f"select data->>'v' from public.sync_records where record_id='f1' and user_id='{A_ID}'")
    check("Exactly equal times: the same device wins on every server (deterministic)", stored == "8" and not r["applied"] and r2["applied"], stored)
    r = push([{"c": "fitness", "id": "f2", "d": {"v": 1}, "m": "2099-01-01T00:00:00Z"}])
    m = psql(f"select modified_at > now() from public.sync_records where record_id='f2' and user_id='{A_ID}'")
    check("A device clock in the future cannot make a change win for ever", m == "f", m)
    r = push([{"c": "fitness", "id": "f1", "del": True, "m": "2026-12-02T00:00:00Z"}])
    _, pl = rpc("sync_pull", {"p_since": 0}, token=A)
    gone = next(x for x in pl["rows"] if x["id"] == "f1")
    check("Deletion stored as a tombstone and delivered by pull", gone["del"] is True and gone["d"] is None)
    r = push([{"c": "credits", "id": "x", "d": {"balance": 999999}, "m": "2026-12-02T00:00:00Z"}])
    check("Unknown collections are refused (e.g. credits)", r["rejected"] and not r["applied"], json.dumps(r["rejected"]))
    r = push([{"c": "fitness", "id": "big", "d": {"x": "y" * 300000}, "m": "2026-12-02T00:00:00Z"}])
    check("Oversized record refused", r["rejected"] and r["rejected"][0]["reason"] == "invalid")
    st, r = rpc("sync_push", {"p_changes": [{"c": "tasks", "id": f"x{i}", "d": {}, "m": "2026-12-02T00:00:00Z"} for i in range(501)], "p_device": "d"}, token=A)
    check("More than 500 changes in one push refused", st >= 400, str(st))
    seq0 = rpc("sync_pull", {"p_since": 0}, token=A)[1]["next"]
    push([{"c": "tasks", "id": f"p{i}", "d": {"i": i}, "m": "2026-12-03T00:00:00Z"} for i in range(25)])
    got, since, pages = [], seq0, 0
    while True:
        _, pg = rpc("sync_pull", {"p_since": since, "p_limit": 10}, token=A); pages += 1
        got += [x["id"] for x in pg["rows"]]; since = pg["next"]
        if not pg["more"]: break
    check("Pull pages through changes in order, nothing missed or repeated", got == [f"p{i}" for i in range(25)] and pages == 3, f"{len(got)} in {pages} pages")

    # ==================================================================
    print("\n=== 6. CLOUD BACKUPS ===")
    _, tok = signup(uname("charlie")); C = tok["access_token"]
    def bk(cs, kind="auto"): return rpc("backup_create", {"p_payload": {"data": cs}, "p_checksum": cs, "p_kind": kind, "p_app_version": "5.6", "p_device": "d"}, token=C)[1]
    r1 = bk("c1"); r2 = bk("c1", "manual"); r3 = bk("c2")
    check("Backup created", r1.get("ok") and r1.get("id"))
    check("Unchanged data is not backed up twice", r2.get("duplicate") is True)
    check("Automatic backup at most once every 20 hours", r3.get("skipped") == "recent", json.dumps(r3))
    r4 = bk("c3", "manual")
    check("Manual backup of changed data is allowed", r4.get("ok") and r4.get("id"))
    _, lst = rpc("backup_list", token=C)
    _, one = rpc("backup_get", {"p_id": r1["id"]}, token=C)
    check("List shows metadata only; get returns the payload", len(lst) == 2 and "payload" not in lst[0] and one["payload"] == {"data": "c1"})
    cid = psql(f"select user_id from public.profiles where username = '{uname('charlie')}'")
    psql(f"update public.cloud_backups set created_at = now() - interval '30 days' where user_id = '{cid}'")
    r5 = bk("c4", "manual")
    left = psql(f"select count(*) from public.cloud_backups where user_id = '{cid}'")
    check("Old backups are kept while there are 3 or fewer (never the only copy)", left == "3", left)
    psql(f"""insert into public.cloud_backups (user_id, created_at, kind, size_bytes, checksum, payload)
             select '{cid}', now() - (g || ' days')::interval, 'auto', 10, 'old' || g, '{{}}' from generate_series(16, 25) g""")
    r6 = bk("c5", "manual")
    rows = psql(f"select count(*), count(*) filter (where created_at < now() - interval '15 days') from public.cloud_backups where user_id = '{cid}'").split("|")
    check("Older than 15 days are pruned, keeping the newest 3", r6.get("pruned", 0) >= 10 and rows[0] == "3", f"pruned {r6.get('pruned')} left {rows}")
    _, big = rpc("backup_create", {"p_payload": {"x": "z" * (9 * 1024 * 1024)}, "p_checksum": "big", "p_kind": "manual", "p_app_version": "5.6", "p_device": "d"}, token=C)
    check("Backups over 8 MB refused with a clear reason", isinstance(big, dict) and big.get("error") == "too_large", str(big)[:80])

    # ==================================================================
    print("\n=== 7. PYQ CATALOGUE ===")
    st, r = call("POST", "/rest/v1/pyq_papers", {"exam": "JEE Main", "year": 2024, "title": "Paper 1", "drive_file_id": "AbCdEfGhIjKlMnOp123"}, token=A)
    check("Players cannot add papers", st >= 400, str(st))
    st, r = call("POST", "/rest/v1/pyq_papers", [
        {"exam": "JEE Main", "subject": "Physics", "year": 2024, "session": "January", "title": "JEE Main 2024 — 27 Jan Shift 1", "drive_file_id": f"Pub{RUN}AAAAAAAAAA", "published": True},
        {"exam": "JEE Main", "subject": "Physics", "year": 2023, "session": None, "title": "Hidden draft", "drive_file_id": f"Hid{RUN}AAAAAAAAAA", "published": False}],
        key=SERVICE_KEY, headers={"Authorization": "Bearer " + SERVICE_KEY, "Prefer": "return=minimal"})
    check("The admin (service role) can add papers", st in (200, 201), str(st))
    st, r = call("GET", f"/rest/v1/pyq_papers?select=title,drive_file_id&drive_file_id=like.*{RUN}*")
    check("Anyone can browse published papers, signed in or not", st == 200 and [x["title"] for x in r] == ["JEE Main 2024 — 27 Jan Shift 1"], str(r))
    st, r = call("POST", "/rest/v1/pyq_papers", {"exam": "X", "year": 2024, "title": "bad id", "drive_file_id": "../../etc"}, key=SERVICE_KEY, headers={"Authorization": "Bearer " + SERVICE_KEY})
    check("Malformed Drive file ids are refused", st >= 400, str(st))
finally:
    s.stop()

passed = sum(1 for r in RESULTS if r[1])
print(f"\n{passed}/{len(RESULTS)} passed")
sys.exit(0 if passed == len(RESULTS) else 1)
