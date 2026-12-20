"""APEX 5.6 — tools/pyq-admin.mjs against the local stack.  python3 tests/cloud/test_admin.py"""
import os, pathlib, subprocess, sys, uuid, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).parent))
import stack
from stack import call, psql
ROOT = pathlib.Path(__file__).resolve().parents[2]
RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok))); print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  — {detail}" if detail else ""))
def admin(*args, key=True):
    env = dict(os.environ, APEX_SUPABASE_URL=stack.URL, APEX_SERVICE_ROLE_KEY=stack.SERVICE_KEY if key else "")
    r = subprocess.run(["node", str(ROOT / "tools" / "pyq-admin.mjs"), *args], env=env, capture_output=True, text=True, timeout=60)
    return r.returncode, (r.stdout + r.stderr).strip()
R = uuid.uuid4().hex[:6]
s = stack.Stack().start()
try:
    print("\n=== PYQ ADMIN SCRIPT ===")
    code, out = admin("list", key=False)
    check("Refuses to run without the service key", code != 0 and "APEX_SERVICE_ROLE_KEY" in out, out[:80])
    code, out = admin("add", "--exam", "JEE Advanced", "--year", "2024", "--title", f"JEE Adv 2024 Paper 1 {R}",
                      "--drive", f"https://drive.google.com/file/d/Adm{R}XXXXXXXXXX/view?usp=sharing", "--subject", "Physics", "--pages", "36")
    check("Adds a paper from a Drive share link", code == 0 and psql(f"select pages from public.pyq_papers where drive_file_id='Adm{R}XXXXXXXXXX'") == "36", out)
    code, out = admin("add", "--exam", "JEE Advanced", "--year", "2024", "--title", f"JEE Adv 2024 Paper 1 (fixed) {R}", "--drive", f"Adm{R}XXXXXXXXXX")
    check("Adding the same Drive file again updates it instead of duplicating", code == 0 and psql(f"select count(*) || '|' || max(title) from public.pyq_papers where drive_file_id='Adm{R}XXXXXXXXXX'") == f"1|JEE Adv 2024 Paper 1 (fixed) {R}", out)
    csvf = pathlib.Path(tempfile.mkdtemp()) / "papers.csv"
    csvf.write_text("\ufeffexam,year,title,drive,subject,session\n"
                    f'MHT CET,2024,"MHT CET 2024, PCM {R}",https://drive.google.com/open?id=Csv1{R}XXXXXXXX,PCM,May\n'
                    f"MHT CET,2023,MHT CET 2023 PCB {R},Csv2{R}XXXXXXXX,PCB,May\n", encoding="utf-8")
    code, out = admin("import", str(csvf))
    check("Imports a CSV (quoted commas, BOM, open?id= links)", code == 0 and psql(f"select count(*) from public.pyq_papers where title like '%{R}' and exam='MHT CET'") == "2", out)
    code, out = admin("hide", f"Csv2{R}XXXXXXXX")
    st, vis = call("GET", f"/rest/v1/pyq_papers?select=title&title=like.*{R}*&exam=eq.MHT%20CET")
    check("Hiding removes a paper from what players see", code == 0 and len(vis) == 1, str(vis))
    code, out = admin("show", f"Csv2{R}XXXXXXXX")
    st, vis = call("GET", f"/rest/v1/pyq_papers?select=title&title=like.*{R}*&exam=eq.MHT%20CET")
    check("Showing brings it back", code == 0 and len(vis) == 2)
    code, out = admin("add", "--exam", "X", "--year", "2024", "--title", "bad", "--drive", "../../etc/passwd")
    check("Rejects something that is not a Drive id", code != 0 and "not a Google Drive" in out, out[:80])
    code, out = admin("list", "--exam", "JEE Advanced")
    check("Lists papers", code == 0 and f"(fixed) {R}" in out)
finally:
    s.stop()
p = sum(1 for r in RESULTS if r[1]); print(f"\n{p}/{len(RESULTS)} passed"); sys.exit(0 if p == len(RESULTS) else 1)
