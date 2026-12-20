"""APEX 5.6 Part 4 — one-off conversion of ALL-CAPS UI labels to sentence case.

Only the logo and page titles keep capitals (the page titles are left as
written in index.html and also styled uppercase in design.css). Run once;
running it again changes nothing, because converted labels are no longer
all capitals.

    python3 tools/sentence-case.py src
"""
import pathlib, re, sys

ACRONYMS = {"XP": "XP", "SAP": "SAP", "PYQ": "PYQ", "PYQS": "PYQs", "OCR": "OCR", "AI": "AI", "ML": "ML",
            "PDF": "PDF", "CSV": "CSV", "JSON": "JSON", "ID": "ID", "APEX": "APEX", "UI": "UI", "BI": "BI",
            "F11": "F11", "OK": "OK", "JEE": "JEE", "MHT": "MHT", "CET": "CET", "NEET": "NEET", "TXT": "TXT",
            "KM": "km", "KG": "kg", "H": "h", "MIN": "min", "VS": "vs", "PB": "PB", "BMI": "BMI", "GPA": "GPA"}
# Capitalised strings that are values, formats or protocol words, not labels.
KEEP = {"POST", "DELETE", "GET", "PUT", "PATCH", "UTC", "T12:00", "YYYY-MM-DD", "INR", "APEXFILES", "APEXDB",
        "F11", "APEX", "APEX ", "ALL", "AM", "PM", "OK"}

def sentence(s):
    out, first = [], True
    for part in re.split(r"([A-Za-z0-9]+)", s):
        if re.fullmatch(r"[A-Za-z0-9]+", part or "") and re.search(r"[A-Za-z]", part):
            up = part.upper()
            if up in ACRONYMS: w = ACRONYMS[up]
            else: w = part.lower(); w = w[:1].upper() + w[1:] if first else w
            first = False; out.append(w)
        else:
            if re.fullmatch(r"[0-9]+", part or ""): first = False
            out.append(part)
    return "".join(out)

def all_caps_label(core):
    letters = re.sub(r"[^A-Za-z]", "", core)
    return len(letters) >= 2 and letters.isupper() and core.strip() not in KEEP and not re.fullmatch(r"[A-Z0-9_]+_[A-Z0-9_]+", core)

PREFIX = r"[●◆⚙←↗✦▤▦✓☰\s]*"
def convert_js(text):
    changed = []
    def rep(m):
        q, body = m.group(1), m.group(2)
        pm = re.match(PREFIX, body); pre, core = body[:pm.end()], body[pm.end():]
        if not all_caps_label(core): return m.group(0)
        new = pre + sentence(core); changed.append((body, new)); return q + new + q
    return re.sub(r'(")((?:[^"\\\n]|\\.)*)"', rep, text), changed

def convert_html(text):
    changed = []
    # Leave the logo, page titles, <title>, scripts and styles alone.
    protected = []
    def protect(m): protected.append(m.group(0)); return f"\x00{len(protected)-1}\x00"
    text = re.sub(r"<script\b.*?</script>|<style\b.*?</style>|<title>.*?</title>|<h1\b.*?</h1>|<div class=\"page-heading\">\s*<h2>.*?</h2>", protect, text, flags=re.S)
    def rep(m):
        body = m.group(1)
        lead = re.match(r"\s*", body).group(0); trail = re.search(r"\s*$", body).group(0)
        inner = body[len(lead):len(body) - len(trail)] if trail else body[len(lead):]
        pm = re.match(PREFIX, inner); pre, core = inner[:pm.end()], inner[pm.end():]
        if not core or not all_caps_label(core): return m.group(0)
        new = pre + sentence(core); changed.append((inner, new)); return ">" + lead + new + trail + "<"
    text = re.sub(r">([^<>]*[A-Z][^<>]*)<", rep, text)
    text = re.sub(r"\x00(\d+)\x00", lambda m: protected[int(m.group(1))], text)
    return text, changed

if __name__ == "__main__":
    src = pathlib.Path(sys.argv[1]); total = 0
    for f in sorted(src.glob("*.js")) + [src / "index.html"]:
        if f.name in ("sw.js", "cloud-config.js"): continue
        t = f.read_text(encoding="utf-8")
        new, ch = (convert_html if f.suffix == ".html" else convert_js)(t)
        if ch: f.write_text(new, encoding="utf-8"); total += len(ch); print(f"{f.name}: {len(ch)}")
    print("total", total)
