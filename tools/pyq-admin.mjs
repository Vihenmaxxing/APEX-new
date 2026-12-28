#!/usr/bin/env node
/* ==========================================
   APEX 5.6 — PYQ library admin (run on YOUR computer only)

   Adds papers to the PYQ catalogue that every APEX player can browse. It
   needs the Supabase service_role key, which can do anything in your
   project, so:
     * it is read from an environment variable, never from a file in the repo;
     * this script is never bundled into the app (it is outside src/);
     * never paste the key into cloud-config.js, a commit, or a chat.

   Setup (once per terminal session):
     Windows PowerShell:
       $env:APEX_SUPABASE_URL = "https://YOUR-PROJECT.supabase.co"
       $env:APEX_SERVICE_ROLE_KEY = "the service_role key"
     macOS / Linux:
       export APEX_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
       export APEX_SERVICE_ROLE_KEY=...

   Commands (Node 18 or newer):
     node tools/pyq-admin.mjs add --exam "JEE Main" --year 2025 --title "JEE Main 2025 — 22 Jan, Shift 1" \
          --drive "https://drive.google.com/file/d/FILE_ID/view" [--subject Physics] [--session January]
          [--type "Question paper"] [--language English] [--pages 24] [--size 2400000]
     node tools/pyq-admin.mjs import papers.csv        (header row: exam,year,title,drive,subject,session,type,language,pages,size)
     node tools/pyq-admin.mjs list [--exam "JEE Main"]
     node tools/pyq-admin.mjs hide  <drive file id or link>     (players stop seeing it)
     node tools/pyq-admin.mjs show  <drive file id or link>
   ========================================== */
import { readFile } from "node:fs/promises";

const URL_ = (process.env.APEX_SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.APEX_SERVICE_ROLE_KEY || "";

function fail(msg) { console.error("✖ " + msg); process.exit(1); }
if (!/^https?:\/\/\S+$/.test(URL_)) fail("Set APEX_SUPABASE_URL to your project URL (Project Settings → API).");
if (KEY.length < 40) fail("Set APEX_SERVICE_ROLE_KEY to the service_role key (Project Settings → API). Keep it secret.");

/* Accepts a bare id or any of the usual Drive link shapes. */
export function driveId(input) {
  const s = String(input || "").trim();
  const m = s.match(/\/d\/([A-Za-z0-9_-]{10,200})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,200})/);
  const id = m ? m[1] : s;
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) fail(`"${s}" is not a Google Drive file id or link.`);
  return id;
}

async function api(method, path, body, extra = {}) {
  const res = await fetch(URL_ + "/rest/v1/" + path, {
    method,
    /* Newer secret keys (sb_secret_…) are not JWTs and go in apikey only. */
    headers: { apikey: KEY, ...(/^eyJ/.test(KEY) ? { Authorization: "Bearer " + KEY } : {}), "Content-Type": "application/json", Prefer: "return=representation", ...extra },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) fail(`${res.status}: ${(data && (data.message || data.details)) || text}`);
  return data;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { out[a.slice(2)] = argv[i + 1]; i++; } else out._.push(a);
  }
  return out;
}

function toRow(o) {
  const year = Number(o.year);
  if (!o.exam || !o.title || !o.drive) fail("Each paper needs exam, year, title and drive.");
  if (!Number.isInteger(year) || year < 1950 || year > 2100) fail(`Bad year: ${o.year}`);
  const row = { exam: String(o.exam).trim(), year, title: String(o.title).trim(), drive_file_id: driveId(o.drive),
                subject: o.subject ? String(o.subject).trim() : null, session: o.session ? String(o.session).trim() : null,
                paper_type: o.type ? String(o.type).trim() : "Question paper", language: o.language ? String(o.language).trim() : null,
                pages: o.pages ? Number(o.pages) : null, size_bytes: o.size ? Number(o.size) : null, published: true };
  return row;
}

/* Minimal CSV (RFC 4180 quotes supported). */
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter(r => r.some(c => c.trim()));
  const head = clean.shift().map(h => h.trim().toLowerCase().replace(/^\uFEFF/, ""));
  return clean.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
if (cmd === "add") {
  const [saved] = await api("POST", "pyq_papers?on_conflict=drive_file_id", toRow(args), { Prefer: "return=representation,resolution=merge-duplicates" });
  console.log(`✔ ${saved.exam} ${saved.year} — ${saved.title}`);
} else if (cmd === "import") {
  if (!args._[1]) fail("Give the CSV file: node tools/pyq-admin.mjs import papers.csv");
  const rows = parseCsv(await readFile(args._[1], "utf8")).map(toRow);
  for (let i = 0; i < rows.length; i += 200) {
    await api("POST", "pyq_papers?on_conflict=drive_file_id", rows.slice(i, i + 200), { Prefer: "return=minimal,resolution=merge-duplicates" });
  }
  console.log(`✔ ${rows.length} paper${rows.length === 1 ? "" : "s"} added or updated.`);
} else if (cmd === "list") {
  const filter = args.exam ? `&exam=eq.${encodeURIComponent(args.exam)}` : "";
  const list = await api("GET", `pyq_papers?select=exam,year,subject,title,drive_file_id,published&order=exam,year.desc,title${filter}`);
  list.forEach(p => console.log(`${p.published ? " " : "×"} ${p.exam} ${p.year} ${p.subject || ""} — ${p.title}  [${p.drive_file_id}]`));
  console.log(`${list.length} paper${list.length === 1 ? "" : "s"} (× = hidden)`);
} else if (cmd === "hide" || cmd === "show") {
  const id = driveId(args._[1]);
  const r = await api("PATCH", `pyq_papers?drive_file_id=eq.${id}`, { published: cmd === "show", updated_at: new Date().toISOString() });
  if (!r.length) fail("No paper with that Drive file.");
  console.log(`✔ ${cmd === "show" ? "Visible" : "Hidden"}: ${r[0].title}`);
} else {
  console.log("Commands: add, import <file.csv>, list [--exam X], hide <drive id>, show <drive id>. See the top of this file.");
}
