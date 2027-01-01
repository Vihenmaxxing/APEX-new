"""A local stand-in for a Supabase project, built from the same components
Supabase runs: PostgreSQL 16, Supabase Auth (GoTrue) and PostgREST, behind a
small gateway that mounts them at /auth/v1 and /rest/v1 and checks the apikey
header the way Supabase's gateway does. A tiny SMTP server catches the emails
Auth sends (password-reset codes).

Nothing in APEX is replaced or mocked: the app talks to this exactly as it
would to https://<project>.supabase.co.

Requirements (Ubuntu): apt-get install postgresql; the postgrest and auth
release binaries (paths below; override with APEX_POSTGREST / APEX_GOTRUE).
"""
import base64, hashlib, hmac, json, os, shutil, socket, socketserver, subprocess, threading, time, urllib.request, urllib.error, pathlib
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

PG_BIN = "/usr/lib/postgresql/16/bin"
POSTGREST = os.environ.get("APEX_POSTGREST", "/tmp/postgrest")
GOTRUE = os.environ.get("APEX_GOTRUE", "/tmp/gotrue/auth")
GOTRUE_MIGRATIONS = os.path.join(os.path.dirname(GOTRUE), "migrations")
SCHEMA = pathlib.Path(__file__).resolve().parents[2] / "supabase" / "apex-schema.sql"
PROGRESSION = pathlib.Path(__file__).resolve().parents[2] / "supabase" / "apex-progression.sql"
UPGRADE58 = pathlib.Path(__file__).resolve().parents[2] / "supabase" / "apex-5.8.sql"

PGDATA, PGPORT = "/tmp/apex-pgdata", 54329
PIDFILE = "/tmp/apex-stack.pids"
def _free_block(start=55400, size=5):
    """Five consecutive free ports, so a stuck earlier run can never block this one."""
    for base in range(start, 60000, 10):
        ok = True
        for p in range(base, base + size):
            t = socket.socket()
            try: t.bind(("localhost", p))
            except OSError: ok = False
            finally: t.close()
        if ok: return list(range(base, base + size))
    raise RuntimeError("no free ports")
GW_PORT, GOTRUE_PORT, PGRST_PORT, SMTP_PORT, TPL_PORT = _free_block()
SECRET = "apex-local-test-secret-at-least-32-characters-long"
DB_PW = "apex-local"

def b64(x): return base64.urlsafe_b64encode(x).rstrip(b"=").decode()
def jwt(payload):
    h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode()); p = b64(json.dumps(payload).encode())
    s = b64(hmac.new(SECRET.encode(), f"{h}.{p}".encode(), hashlib.sha256).digest())
    return f"{h}.{p}.{s}"
NOW = int(time.time())
ANON_KEY = jwt({"role": "anon", "iss": "supabase", "iat": NOW, "exp": NOW + 10 * 365 * 86400})
SERVICE_KEY = jwt({"role": "service_role", "iss": "supabase", "iat": NOW, "exp": NOW + 10 * 365 * 86400})
# 5.7: newer Supabase projects issue publishable keys, which are not JWTs.
# The gateway below treats one the strict way: it is accepted in the apikey
# header, a request without Authorization runs as the anonymous role, and a
# bearer token that is not a JWT is refused.
PUBLISHABLE_KEY = "sb_publishable_apexLocalTestKey_0123456789abcd"
def _is_jwt(t): return t.count(".") == 2 and t.startswith("eyJ")
URL = f"http://localhost:{GW_PORT}"

MAILBOX = []

def _run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)
def psql(sql, user="postgres", db="apex", check=True):
    r = subprocess.run(["runuser", "-u", "postgres", "--", f"{PG_BIN}/psql", "-h", "/tmp", "-p", str(PGPORT),
                        "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t", "-c", sql],
                       capture_output=True, text=True)
    if check and r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()
def wait_port(port, t=20):
    end = time.time() + t
    while time.time() < end:
        try: socket.create_connection(("localhost", port), 0.5).close(); return
        except OSError: time.sleep(0.2)
    raise RuntimeError(f"port {port} did not open")

# ---------------- SMTP sink ----------------
class SMTPHandler(socketserver.StreamRequestHandler):
    def handle(self):
        w = lambda s: self.wfile.write((s + "\r\n").encode())
        w("220 apex-test ESMTP"); mail = {"to": [], "data": ""}
        while True:
            line = self.rfile.readline()
            if not line: return
            cmd = line.decode(errors="replace").strip(); up = cmd.upper()
            if up.startswith("EHLO"): w("250-apex-test"); w("250-AUTH PLAIN LOGIN"); w("250 OK")
            elif up.startswith("HELO"): w("250 OK")
            elif up.startswith("AUTH"):
                if "LOGIN" in up and len(cmd.split()) == 2:
                    w("334 VXNlcm5hbWU6"); self.rfile.readline(); w("334 UGFzc3dvcmQ6"); self.rfile.readline()
                w("235 OK")
            elif up.startswith("MAIL FROM"): w("250 OK")
            elif up.startswith("RCPT TO"): mail["to"].append(cmd.split(":", 1)[1].strip(" <>")); w("250 OK")
            elif up == "DATA":
                w("354 go"); buf = []
                while True:
                    l = self.rfile.readline().decode(errors="replace")
                    if l.strip() == ".": break
                    buf.append(l)
                mail["data"] = "".join(buf); MAILBOX.append(dict(mail)); mail = {"to": [], "data": ""}; w("250 OK")
            elif up == "QUIT": w("221 bye"); return
            else: w("250 OK")

# ---------------- Email template server (recovery mail carries the 6-digit code) ----------------
RECOVERY_TEMPLATE = "<p>Your APEX password reset code is: <strong>{{ .Token }}</strong></p>"
class TplHandler(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = RECOVERY_TEMPLATE.encode(); self.send_response(200)
        self.send_header("Content-Type", "text/html"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)

# ---------------- Gateway (what Supabase's API gateway does) ----------------
class Gateway(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info, prefer, accept-profile, content-profile")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.send_header("Content-Length", "0"); self.end_headers()
    def proxy(self):
        if self.path.startswith("/auth/v1/"): target = f"http://localhost:{GOTRUE_PORT}" + self.path[len("/auth/v1"):]
        elif self.path.startswith("/rest/v1/"): target = f"http://localhost:{PGRST_PORT}" + self.path[len("/rest/v1"):]
        else: return self.reply(404, b'{"message":"no route"}')
        if self.headers.get("apikey") not in (ANON_KEY, SERVICE_KEY, PUBLISHABLE_KEY):
            return self.reply(401, b'{"message":"Invalid API key"}')
        if self.headers.get("apikey") == PUBLISHABLE_KEY:
            auth = self.headers.get("Authorization") or ""
            if auth and not _is_jwt(auth[7:] if auth.lower().startswith("bearer ") else auth):
                with open("/tmp/apex-refused.log", "a") as f: f.write(f"{self.command} {self.path}\n")
                return self.reply(401, b'{"message":"Invalid JWT: the Authorization header must hold a JWT"}')
        n = int(self.headers.get("Content-Length") or 0); body = self.rfile.read(n) if n else None
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "content-length", "connection")}
        if "authorization" not in {k.lower() for k in hdrs}:
            hdrs["Authorization"] = "Bearer " + (ANON_KEY if self.headers.get("apikey") == PUBLISHABLE_KEY else self.headers.get("apikey"))
        req = urllib.request.Request(target, data=body, headers=hdrs, method=self.command)
        try:
            with urllib.request.urlopen(req, timeout=30) as r: status, data, ct = r.status, r.read(), r.headers.get("Content-Type", "application/json")
        except urllib.error.HTTPError as e: status, data, ct = e.code, e.read(), e.headers.get("Content-Type", "application/json")
        self.reply(status, data, ct)
    def reply(self, status, data, ct="application/json"):
        self.send_response(status); self.cors(); self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = proxy

class ReusableTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True      # must be set before bind, i.e. on the class
    daemon_threads = True

class Stack:
    def __init__(self): self.procs = []; self.servers = []
    def start(self):
        # Leftovers from an interrupted run would hold the ports. Their PIDs
        # were recorded when they started; only those exact processes are stopped.
        if os.path.exists(PIDFILE):
            for pid in open(PIDFILE).read().split():
                try: os.kill(int(pid), 15)
                except (OSError, ValueError): pass
            os.remove(PIDFILE)
        if os.path.exists(os.path.join(PGDATA, "postmaster.pid")):
            subprocess.run(["runuser", "-u", "postgres", "--", f"{PG_BIN}/pg_ctl", "-D", PGDATA, "-m", "fast", "stop"], capture_output=True)
        time.sleep(0.3)
        fresh = not os.path.exists(PGDATA)
        if fresh:
            os.makedirs(PGDATA); shutil.chown(PGDATA, "postgres", "postgres")
            _run(["runuser", "-u", "postgres", "--", f"{PG_BIN}/initdb", "-D", PGDATA, "-A", "trust", "-U", "postgres"])
        _run(["runuser", "-u", "postgres", "--", f"{PG_BIN}/pg_ctl", "-D", PGDATA, "-o", f"-p {PGPORT} -k /tmp -c listen_addresses=localhost", "-l", "/tmp/apex-pg.log", "-w", "start"])
        self.procs.append("pg")
        if fresh: self.bootstrap()
        psql(SCHEMA.read_text())          # applying it on every start also tests that it is re-runnable
        psql(PROGRESSION.read_text())
        psql(UPGRADE58.read_text())       # 5.8: always last
        psql("notify pgrst, 'reload schema';")
        for cls, port in [(SMTPHandler, SMTP_PORT)]:
            srv = ReusableTCPServer(("localhost", port), cls)
            threading.Thread(target=srv.serve_forever, daemon=True).start(); self.servers.append(srv)
        for cls, port in [(TplHandler, TPL_PORT), (Gateway, GW_PORT)]:
            srv = ThreadingHTTPServer(("localhost", port), cls); threading.Thread(target=srv.serve_forever, daemon=True).start(); self.servers.append(srv)
        env = dict(os.environ, **self.gotrue_env())
        self.procs.append(subprocess.Popen([GOTRUE, "serve"], env=env, cwd=os.path.dirname(GOTRUE), stdout=open("/tmp/apex-gotrue.log", "w"), stderr=subprocess.STDOUT))
        cfg = pathlib.Path("/tmp/apex-postgrest.conf")
        cfg.write_text(f'db-uri = "postgres://authenticator:{DB_PW}@localhost:{PGPORT}/apex"\ndb-schemas = "public"\ndb-anon-role = "anon"\n'
                       f'jwt-secret = "{SECRET}"\nserver-port = {PGRST_PORT}\nserver-host = "localhost"\n')
        self.procs.append(subprocess.Popen([POSTGREST, str(cfg)], stdout=open("/tmp/apex-postgrest.log", "w"), stderr=subprocess.STDOUT))
        open(PIDFILE, "w").write(" ".join(str(p.pid) for p in self.procs if p != "pg"))
        wait_port(GOTRUE_PORT); wait_port(PGRST_PORT)
        for _ in range(50):
            try:
                urllib.request.urlopen(urllib.request.Request(f"{URL}/rest/v1/pyq_papers?select=id&limit=1", headers={"apikey": ANON_KEY}), timeout=2); break
            except Exception: time.sleep(0.2)
        return self
    def gotrue_env(self):
        return {
            "GOTRUE_API_HOST": "localhost", "PORT": str(GOTRUE_PORT), "API_EXTERNAL_URL": f"{URL}/auth/v1",
            "GOTRUE_DB_DRIVER": "postgres",
            "DATABASE_URL": f"postgres://supabase_auth_admin:{DB_PW}@localhost:{PGPORT}/apex?sslmode=disable&search_path=auth",
            "GOTRUE_DB_MIGRATIONS_PATH": GOTRUE_MIGRATIONS,
            "GOTRUE_SITE_URL": "http://localhost", "GOTRUE_JWT_SECRET": SECRET, "GOTRUE_JWT_EXP": "3600",
            "GOTRUE_JWT_AUD": "authenticated", "GOTRUE_JWT_DEFAULT_GROUP_NAME": "authenticated", "GOTRUE_JWT_ADMIN_ROLES": "service_role",
            "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true", "GOTRUE_MAILER_AUTOCONFIRM": "true", "GOTRUE_DISABLE_SIGNUP": "false",
            "GOTRUE_SMTP_HOST": "localhost", "GOTRUE_SMTP_PORT": str(SMTP_PORT), "GOTRUE_SMTP_USER": "test", "GOTRUE_SMTP_PASS": "test",
            "GOTRUE_SMTP_ADMIN_EMAIL": "noreply@apex.test", "GOTRUE_SMTP_SENDER_NAME": "APEX", "GOTRUE_SMTP_MAX_FREQUENCY": "1s",
            "GOTRUE_MAILER_TEMPLATES_RECOVERY": f"http://localhost:{TPL_PORT}/recovery.html",
            "GOTRUE_MAILER_OTP_EXP": "3600", "GOTRUE_RATE_LIMIT_EMAIL_SENT": "10000", "GOTRUE_RATE_LIMIT_VERIFY": "10000",
            "GOTRUE_RATE_LIMIT_TOKEN_REFRESH": "10000", "GOTRUE_RATE_LIMIT_SIGN_IN_SIGN_UPS": "10000", "GOTRUE_RATE_LIMIT_OTP": "10000",
            "GOTRUE_PASSWORD_MIN_LENGTH": "8", "GOTRUE_LOG_LEVEL": "warn",
        }
    def bootstrap(self):
        psql("create database apex;", db="postgres")
        psql(f"""
          create role anon nologin noinherit; create role authenticated nologin noinherit;
          create role service_role nologin noinherit bypassrls; create role dashboard_user nologin;
          create role authenticator login noinherit password '{DB_PW}'; grant anon, authenticated, service_role to authenticator;
          create role supabase_auth_admin login createrole noinherit password '{DB_PW}';
          create schema auth authorization supabase_auth_admin; grant create on database apex to supabase_auth_admin;
          alter role supabase_auth_admin set search_path = auth;
          create schema extensions; grant usage on schema extensions to anon, authenticated, service_role;
          grant usage on schema public to anon, authenticated, service_role;
          alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
          alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
          alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;""")
        env = dict(os.environ, **self.gotrue_env())
        r = subprocess.run([GOTRUE, "migrate"], env=env, cwd=os.path.dirname(GOTRUE), capture_output=True, text=True)
        if r.returncode: raise RuntimeError("auth migrate failed: " + r.stdout[-2000:] + r.stderr[-2000:])
        psql("grant usage on schema auth to anon, authenticated, service_role;")
    def stop(self):
        for p in self.procs:
            if p == "pg":
                subprocess.run(["runuser", "-u", "postgres", "--", f"{PG_BIN}/pg_ctl", "-D", PGDATA, "-m", "fast", "stop"], capture_output=True)
            else:
                p.terminate()
                try: p.wait(5)
                except Exception: p.kill()
        for s in self.servers: s.shutdown(); s.server_close()

# ---------------- small REST helper used by the database tests ----------------
def call(method, path, body=None, token=None, key=None, headers=None):
    h = {"apikey": key or ANON_KEY, "Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    if headers: h.update(headers)
    req = urllib.request.Request(URL + path, data=None if body is None else json.dumps(body).encode(), headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r: raw = r.read(); return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw.decode(errors="replace")
