/* ==========================================
   APEX 5.6 — QUOTES

   Where the quotes come from
     * DEFAULT quotes live in quotes.txt, a plain text file packaged inside the
       application (src/quotes.txt — Tauri bundles src/, Capacitor copies it,
       and the service worker caches it). Nothing has to be imported by hand.
     * YOUR quotes — the ones you add in Settings, plus any you imported in
       5.1–5.5 — stay in apexQuoteLibrary, the original 5.0 key.
     * Your edits to and removals of DEFAULT quotes are stored separately in
       apexQuoteDefaultEdits, keyed by the original quote's fingerprint.

   Because the three are separate, an APEX update that changes quotes.txt
   never overwrites anything you created, and "Restore default quotes" only
   clears your edits and removals of the defaults — your own quotes stay.

   If quotes.txt is missing or unreadable
     The last good copy is kept in apexQuoteDefaultsCache and used instead. On
     a first launch with no cache (for example a page opened from file://,
     where fetch() is blocked) a short built-in emergency set is used, so the
     home card always has a quote. Malformed lines are skipped and counted,
     never allowed to break the rest of the file.

   Attributions are restricted to quotations reliably attributed to the named
   person. Lines of disputed or proverbial origin are marked as such rather
   than given a false author. Known traps deliberately avoided: the "we are
   what we repeatedly do" line is Will Durant summarising Aristotle; the "it
   always seems impossible until it's done" line has no reliable source for
   Mandela. Neither is in quotes.txt.
   ========================================== */

/* ---------- Storage keys ----------
   apexQuoteLibrary and apexDailyQuote are unchanged from 5.0 — do not rename. */
const QUOTE_KEYS = {
  personal:     "apexQuoteLibrary",
  dailyPick:    "apexDailyQuote",
  prefs:        "apexQuotePrefs",
  defaultEdits: "apexQuoteDefaultEdits",     // new in 5.6
  defaultsCache:"apexQuoteDefaultsCache"     // new in 5.6, a cache only
};
const QUOTE_FILE = "quotes.txt";
const QUOTE_MAX_LENGTH = 400, QUOTE_AUTHOR_MAX = 80;

/* Used only until quotes.txt has been read for the first time. */
const QUOTE_EMERGENCY = [
  { text: "Discipline equals freedom.", author: "Jocko Willink" },
  { text: "The impediment to action advances action. What stands in the way becomes the way.", author: "Marcus Aurelius" },
  { text: "He who has a why to live can bear almost any how.", author: "Friedrich Nietzsche" },
  { text: "We suffer more often in imagination than in reality.", author: "Seneca" },
  { text: "The expert in anything was once a beginner.", author: "Helen Hayes" },
  { text: "Start where you are. Use what you have. Do what you can.", author: "Arthur Ashe" }
];

/* ---------- Fingerprints ----------
   Case, punctuation and whitespace insensitive, so the same quote typed twice
   is caught as a duplicate. */
function quoteFingerprint(q) {
  return String(q && q.text || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"']/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- Parsing ----------
   One quote per line. "Text | Author" splits on the first pipe. Blank lines
   and lines starting with # are ignored. A trailing "— Author" or "- Author"
   is also recognised. Returns the quotes and how many lines were rejected. */
function quoteParseDetailed(text) {
  const quotes = [], rejected = [];
  String(text || "").split(/\r\n|\r|\n/).forEach((line, i) => {
    const trimmed = line.replace(/^\uFEFF/, "").trim();      // strip a UTF-8 BOM
    if (!trimmed || trimmed.startsWith("#")) return;
    let body = trimmed, author = "";
    const pipe = body.indexOf("|");
    if (pipe >= 0) {
      author = body.slice(pipe + 1).trim();
      body = body.slice(0, pipe).trim();
    } else {
      const dash = body.match(/\s+[—–-]{1,2}\s*([^—–-]{2,60})$/);
      if (dash) { author = dash[1].trim(); body = body.slice(0, dash.index).trim(); }
    }
    body = body.replace(/^["“”']+|["“”']+$/g, "").trim();
    if (!body || body.length > QUOTE_MAX_LENGTH || author.length > QUOTE_AUTHOR_MAX || author.includes("|")) {
      rejected.push(i + 1); return;
    }
    quotes.push({ text: body, author });
  });
  return { quotes, rejected };
}
function quoteParseText(text) { return quoteParseDetailed(text).quotes; }

/* ---------- Default library (quotes.txt) ---------- */
let QUOTE_DEFAULTS = [];
const quoteFileStatus = { source: "none", count: 0, rejected: 0, error: "", loadedAt: null };

function quoteDedupe(list) {
  const seen = new Set(), out = [];
  list.forEach(q => { const fp = quoteFingerprint(q); if (fp && !seen.has(fp)) { seen.add(fp); out.push({ text: q.text, author: q.author || "" }); } });
  return out;
}
/* Synchronous start: last good copy, else the emergency set. */
(function quoteBootDefaults() {
  const cached = ApexStore.read(QUOTE_KEYS.defaultsCache, null);
  if (cached && Array.isArray(cached.quotes) && cached.quotes.length) {
    QUOTE_DEFAULTS = quoteDedupe(cached.quotes.filter(q => q && typeof q.text === "string"));
    Object.assign(quoteFileStatus, { source: "cache", count: QUOTE_DEFAULTS.length, loadedAt: cached.at || null });
  }
  if (!QUOTE_DEFAULTS.length) {
    QUOTE_DEFAULTS = QUOTE_EMERGENCY.slice();
    Object.assign(quoteFileStatus, { source: "emergency", count: QUOTE_DEFAULTS.length });
  }
})();

/* Reads the packaged quotes.txt. Never throws; resolves with the status. */
function quoteLoadDefaults() {
  if (typeof fetch !== "function") {
    quoteFileStatus.error = "This environment cannot read the packaged quotes file.";
    return Promise.resolve(quoteFileStatus);
  }
  return fetch(QUOTE_FILE, { cache: "no-cache" })
    .then(res => { if (!res.ok) throw new Error(`quotes.txt returned HTTP ${res.status}`); return res.text(); })
    .then(text => {
      const { quotes, rejected } = quoteParseDetailed(text);
      const list = quoteDedupe(quotes);
      if (!list.length) throw new Error("quotes.txt contained no usable quotes");
      QUOTE_DEFAULTS = list;
      ApexStore.write(QUOTE_KEYS.defaultsCache, { at: new Date().toISOString(), quotes: list });
      Object.assign(quoteFileStatus, { source: "file", count: list.length, rejected: rejected.length, error: "", loadedAt: new Date().toISOString() });
      if (rejected.length) console.warn(`APEX quotes: ${rejected.length} malformed line(s) in quotes.txt skipped (lines ${rejected.slice(0, 10).join(", ")}).`);
      return quoteFileStatus;
    })
    .catch(err => {
      console.warn("APEX quotes: could not read quotes.txt —", err && err.message);
      quoteFileStatus.error = String(err && err.message || err);
      return quoteFileStatus;
    });
}

/* ---------- Your edits to the defaults ---------- */
function quoteLoadEdits() {
  const raw = ApexStore.read(QUOTE_KEYS.defaultEdits, null);
  const edits = { hidden: [], edited: {} };
  if (raw && typeof raw === "object") {
    if (Array.isArray(raw.hidden)) edits.hidden = raw.hidden.filter(x => typeof x === "string");
    if (raw.edited && typeof raw.edited === "object")
      Object.entries(raw.edited).forEach(([fp, q]) => {
        if (q && typeof q.text === "string" && q.text.trim()) edits.edited[fp] = { text: q.text.trim(), author: String(q.author || "").trim() };
      });
  }
  return edits;
}
const quoteSaveEdits = edits => ApexStore.write(QUOTE_KEYS.defaultEdits, edits);

/* The defaults as you see them: removals hidden, edits applied. Each keeps
   the id of the ORIGINAL line, so a later edit or removal still finds it. */
function quoteEffectiveDefaults() {
  const edits = quoteLoadEdits(), hidden = new Set(edits.hidden);
  return QUOTE_DEFAULTS
    .map(q => ({ q, fp: quoteFingerprint(q) }))
    .filter(x => !hidden.has(x.fp))
    .map(({ q, fp }) => {
      const e = edits.edited[fp];
      return { id: "d:" + fp, text: e ? e.text : q.text, author: e ? e.author : (q.author || ""), source: "default", edited: !!e };
    });
}

/* ---------- Your own quotes ---------- */
function quoteNewId() { return "p-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7); }
function quoteLoadPersonal() {
  const raw = ApexStore.read(QUOTE_KEYS.personal, []);
  if (!Array.isArray(raw)) return [];
  let needsIds = false;
  const list = raw.map((q, i) => {
    let item = null;
    if (typeof q === "string") item = { text: q.trim(), author: "" };
    else if (q && typeof q.text === "string") item = { text: String(q.text).trim(), author: String(q.author || "").trim(), id: q.id };
    if (!item || !item.text) return null;
    if (!item.id) { item.id = "p-legacy-" + i + "-" + quoteFingerprint(item).slice(0, 24).replace(/\s/g, "-"); needsIds = true; }
    return item;
  }).filter(Boolean);
  if (needsIds) quoteSavePersonal(list);     // gives 5.0–5.5 quotes stable ids, content unchanged
  return list;
}
function quoteSavePersonal(list) {
  return ApexStore.write(QUOTE_KEYS.personal, list.map(q => ({ id: q.id, text: q.text, author: q.author || "" })));
}

/* ---------- Preferences ---------- */
const QUOTE_MODES = { BUILTIN: "builtin", PERSONAL: "personal", BOTH: "both" };
function quoteDefaultPrefs() { return { mode: QUOTE_MODES.BOTH, v: 1 }; }
function quoteLoadPrefs() {
  const raw = ApexStore.read(QUOTE_KEYS.prefs, null);
  const prefs = quoteDefaultPrefs();
  if (raw && typeof raw === "object" && Object.values(QUOTE_MODES).includes(raw.mode)) prefs.mode = raw.mode;
  return prefs;
}
function quoteSavePrefs(prefs) { return ApexStore.write(QUOTE_KEYS.prefs, prefs); }

/* ---------- Management ---------- */
function quoteAllFingerprints(exceptId) {
  const fps = new Set();
  quoteEffectiveDefaults().forEach(q => { if (q.id !== exceptId) fps.add(quoteFingerprint(q)); });
  quoteLoadPersonal().forEach(q => { if (q.id !== exceptId) fps.add(quoteFingerprint(q)); });
  return fps;
}
function quoteValidate(text, author) {
  const t = String(text || "").trim().replace(/^["“”']+|["“”']+$/g, "").trim(), a = String(author || "").trim();
  if (!t) return { ok: false, message: "Write the quote first." };
  if (t.length > QUOTE_MAX_LENGTH) return { ok: false, message: `Keep quotes under ${QUOTE_MAX_LENGTH} characters.` };
  if (a.length > QUOTE_AUTHOR_MAX) return { ok: false, message: `Keep the author under ${QUOTE_AUTHOR_MAX} characters.` };
  if (/[\r\n]/.test(t) || t.includes("|") || a.includes("|")) return { ok: false, message: "Quotes can’t contain line breaks or the | character." };
  return { ok: true, text: t, author: a };
}
function quoteList() {
  return quoteEffectiveDefaults().concat(quoteLoadPersonal().map(q => ({ ...q, source: "personal", edited: false })));
}
function quoteAdd(text, author) {
  const v = quoteValidate(text, author); if (!v.ok) return v;
  if (quoteAllFingerprints().has(quoteFingerprint(v))) return { ok: false, message: "That quote is already in your library." };
  const list = quoteLoadPersonal();
  list.push({ id: quoteNewId(), text: v.text, author: v.author });
  if (!quoteSavePersonal(list)) return { ok: false, message: "Could not save the quote. Nothing was changed." };
  return { ok: true, message: "Quote added." };
}
function quoteUpdate(id, text, author) {
  const v = quoteValidate(text, author); if (!v.ok) return v;
  if (quoteAllFingerprints(id).has(quoteFingerprint(v))) return { ok: false, message: "Another quote already says that." };
  if (String(id).startsWith("d:")) {
    const fp = id.slice(2);
    if (!QUOTE_DEFAULTS.some(q => quoteFingerprint(q) === fp)) return { ok: false, message: "That default quote no longer exists." };
    const edits = quoteLoadEdits();
    const original = QUOTE_DEFAULTS.find(q => quoteFingerprint(q) === fp);
    if (original.text === v.text && (original.author || "") === v.author) delete edits.edited[fp];
    else edits.edited[fp] = { text: v.text, author: v.author };
    if (!quoteSaveEdits(edits)) return { ok: false, message: "Could not save the change." };
  } else {
    const list = quoteLoadPersonal(), i = list.findIndex(q => q.id === id);
    if (i < 0) return { ok: false, message: "That quote no longer exists." };
    list[i] = { ...list[i], text: v.text, author: v.author };
    if (!quoteSavePersonal(list)) return { ok: false, message: "Could not save the change." };
  }
  ApexStore.remove(QUOTE_KEYS.dailyPick);
  return { ok: true, message: "Quote updated." };
}
function quoteRemove(id) {
  if (String(id).startsWith("d:")) {
    const fp = id.slice(2), edits = quoteLoadEdits();
    if (!edits.hidden.includes(fp)) edits.hidden.push(fp);
    delete edits.edited[fp];
    if (!quoteSaveEdits(edits)) return { ok: false, message: "Could not remove the quote." };
  } else {
    const list = quoteLoadPersonal(), next = list.filter(q => q.id !== id);
    if (next.length === list.length) return { ok: false, message: "That quote no longer exists." };
    if (!quoteSavePersonal(next)) return { ok: false, message: "Could not remove the quote." };
  }
  ApexStore.remove(QUOTE_KEYS.dailyPick);
  return { ok: true, message: "Quote removed." };
}
/* Brings back every default you removed and undoes every edit to a default.
   Your own quotes are not touched. */
function quoteRestoreDefaults() {
  const edits = quoteLoadEdits();
  const restored = edits.hidden.length, reverted = Object.keys(edits.edited).length;
  if (!quoteSaveEdits({ hidden: [], edited: {} })) return { ok: false, message: "Could not restore the defaults." };
  ApexStore.remove(QUOTE_KEYS.dailyPick);
  return { ok: true, restored, reverted,
           message: restored || reverted ? `Restored ${restored} removed and ${reverted} edited default quote${restored + reverted === 1 ? "" : "s"}. Your own quotes are unchanged.`
                                         : "The default quotes are already as shipped. Your own quotes are unchanged." };
}

/* Import a .txt file into YOUR quotes. "merge" (default) or "replace". */
function quoteImport(text, mode = "merge") {
  const { quotes: parsed, rejected } = quoteParseDetailed(text);
  if (!parsed.length) {
    return { ok: false, added: 0, duplicates: 0, total: quoteLoadPersonal().length,
             message: "No usable quotes found. Put one quote per line, optionally as \"Quote | Author\"." };
  }
  const existing = mode === "replace" ? [] : quoteLoadPersonal();
  const seen = new Set(existing.map(quoteFingerprint));
  quoteEffectiveDefaults().forEach(q => seen.add(quoteFingerprint(q)));
  let added = 0, duplicates = 0;
  parsed.forEach(q => {
    const fp = quoteFingerprint(q);
    if (!fp) return;
    if (seen.has(fp)) { duplicates++; return; }
    seen.add(fp); existing.push({ id: quoteNewId(), text: q.text, author: q.author }); added++;
  });
  if (!quoteSavePersonal(existing)) {
    return { ok: false, added: 0, duplicates, total: quoteLoadPersonal().length,
             message: "Could not save the quotes — storage refused the write. Nothing was changed." };
  }
  ApexStore.remove(QUOTE_KEYS.dailyPick);
  const parts = [`${added} quote${added === 1 ? "" : "s"} imported`];
  if (duplicates) parts.push(`${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped`);
  if (rejected.length) parts.push(`${rejected.length} malformed line${rejected.length === 1 ? "" : "s"} skipped`);
  parts.push(`${existing.length} of your own quotes`);
  return { ok: true, added, duplicates, total: existing.length, message: parts.join(" · ") + "." };
}
function quoteClearPersonal() {
  const n = quoteLoadPersonal().length;
  quoteSavePersonal([]);
  ApexStore.remove(QUOTE_KEYS.dailyPick);
  return n;
}

/* ---------- The active pool ----------
   An empty selection never produces an empty card: it falls back to your
   view of the defaults, and if you removed every one of those, to the
   defaults as shipped. */
function quoteActivePool() {
  const prefs = quoteLoadPrefs(), personal = quoteLoadPersonal(), defaults = quoteEffectiveDefaults();
  let pool;
  if (prefs.mode === QUOTE_MODES.BUILTIN) pool = defaults.slice();
  else if (prefs.mode === QUOTE_MODES.PERSONAL) pool = personal.slice();
  else pool = defaults.concat(personal);
  if (!pool.length) pool = defaults.length ? defaults.slice() : QUOTE_DEFAULTS.slice();
  return pool;
}

/* ---------- Daily selection ----------
   Deterministic per local day, and the stored pick carries the quote itself,
   so a refresh never reshuffles and an edited library cannot make yesterday's
   index point at a different quote. */
function quoteHashDay(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.abs(h >>> 0);
}
function quoteOfTheDay(dayKey = ApexDate.today()) {
  const pool = quoteActivePool();
  if (!pool.length) return null;
  const saved = ApexStore.read(QUOTE_KEYS.dailyPick, null);
  if (saved && saved.date === dayKey && saved.text) {
    const still = pool.find(q => quoteFingerprint(q) === saved.fp);
    if (still) return still;
  }
  const chosen = pool[quoteHashDay(dayKey) % pool.length];
  ApexStore.write(QUOTE_KEYS.dailyPick, { date: dayKey, text: chosen.text, author: chosen.author || "", fp: quoteFingerprint(chosen) });
  return chosen;
}

function quoteStats() {
  const personal = quoteLoadPersonal(), defaults = quoteEffectiveDefaults(), edits = quoteLoadEdits();
  return { builtin: defaults.length, shipped: QUOTE_DEFAULTS.length, personal: personal.length,
           hidden: edits.hidden.length, edited: Object.keys(edits.edited).length,
           mode: quoteLoadPrefs().mode, active: quoteActivePool().length, file: { ...quoteFileStatus } };
}

window.ApexQuotes = {
  KEYS: QUOTE_KEYS, MODES: QUOTE_MODES,
  get BUILTIN() { return quoteEffectiveDefaults(); },
  get SHIPPED() { return QUOTE_DEFAULTS.slice(); },
  parse: quoteParseText, parseDetailed: quoteParseDetailed, import: quoteImport, clearPersonal: quoteClearPersonal,
  loadPersonal: quoteLoadPersonal, loadPrefs: quoteLoadPrefs, savePrefs: quoteSavePrefs,
  list: quoteList, add: quoteAdd, update: quoteUpdate, remove: quoteRemove, restoreDefaults: quoteRestoreDefaults,
  pool: quoteActivePool, ofTheDay: quoteOfTheDay, stats: quoteStats, fingerprint: quoteFingerprint,
  loadDefaults: quoteLoadDefaults, fileStatus: () => ({ ...quoteFileStatus })
};

/* Read quotes.txt now, then refresh anything already showing a quote. */
window.ApexQuotes.ready = quoteLoadDefaults().then(status => {
  try { if (typeof showDailyQuote === "function") showDailyQuote(); } catch (e) {}
  try { if (document.getElementById("settingsQuotes")) renderQuoteSettings(); } catch (e) {}
  return status;
});

/* ============================================================
   SETTINGS → QUOTES
   ============================================================ */
let quoteFilter = "", quoteShown = 40, quoteEditing = null;

function quoteMsg(text, tone) {
  const m = document.getElementById("apexQuoteMsg");
  if (!m) return;
  m.textContent = text || ""; m.dataset.tone = tone || "";
}
function quoteRefresh(message, tone) {
  try { if (typeof showDailyQuote === "function") showDailyQuote(); } catch (e) {}
  renderQuoteSettings();
  if (message) quoteMsg(message, tone);
}

/* Renders into the Settings page. `host` is optional: called with no
   argument it replaces the existing card in place. */
function renderQuoteSettings(host) {
  const existing = document.getElementById("settingsQuotes");
  const root = host || (existing && existing.parentNode) || document.getElementById("settingsRoot");
  if (!root || typeof el !== "function" || typeof btn !== "function") return;
  const keepMsg = document.getElementById("apexQuoteMsg");
  const previous = keepMsg ? { text: keepMsg.textContent, tone: keepMsg.dataset.tone } : null;

  const stats = ApexQuotes.stats();
  const card = el("section", "card settings-section quote-settings");
  card.id = "settingsQuotes";
  card.appendChild(el("h3", "", "Quotes"));
  const fileLine = stats.file.source === "file"
    ? `${stats.shipped} default quotes are read from the quotes file that ships with APEX.`
    : stats.file.source === "cache"
      ? `The quotes file could not be read just now, so the last good copy (${stats.shipped} quotes) is being used.`
      : `The quotes file has not been read yet, so a short built-in set (${stats.shipped} quotes) is being used.`;
  card.appendChild(el("p", "muted-small",
    `${fileLine} You have ${stats.personal} of your own. ` +
    (stats.hidden || stats.edited ? `${stats.hidden} default${stats.hidden === 1 ? "" : "s"} removed and ${stats.edited} edited. ` : "") +
    `${stats.active} quotes are in the daily rotation.`));
  if (stats.file.rejected) card.appendChild(el("p", "muted-small", `${stats.file.rejected} line${stats.file.rejected === 1 ? "" : "s"} in the quotes file could not be read and were skipped.`));

  /* Which quotes the daily card draws from */
  const modes = [
    [QUOTE_MODES.BOTH, "Defaults and my quotes"],
    [QUOTE_MODES.BUILTIN, "Defaults only"],
    [QUOTE_MODES.PERSONAL, "My quotes only"]
  ];
  const seg = el("div", "quote-mode-seg");
  seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", "Quotes shown on the home card");
  modes.forEach(([value, label]) => {
    const b = btn(label, "secondary" + (stats.mode === value ? " on" : ""), () => {
      const prefs = ApexQuotes.loadPrefs(); prefs.mode = value; ApexQuotes.savePrefs(prefs);
      ApexStore.remove(QUOTE_KEYS.dailyPick);
      quoteRefresh(value === QUOTE_MODES.PERSONAL && !stats.personal ? "You have no quotes of your own yet, so the defaults are shown until you add some." : "");
    });
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(stats.mode === value));
    seg.appendChild(b);
  });
  card.appendChild(seg);

  /* Add */
  const add = el("form", "quote-add");
  add.noValidate = true;
  const t = el("textarea"); t.id = "quoteAddText"; t.rows = 2; t.maxLength = QUOTE_MAX_LENGTH; t.placeholder = "Write a quote";
  t.setAttribute("aria-label", "Quote text");
  const a = el("input"); a.id = "quoteAddAuthor"; a.maxLength = QUOTE_AUTHOR_MAX; a.placeholder = "Author (optional)";
  a.setAttribute("aria-label", "Author");
  const addBtn = el("button", "", "Add quote"); addBtn.type = "submit";
  add.append(t, a, addBtn);
  add.addEventListener("submit", e => {
    e.preventDefault();
    const r = ApexQuotes.add(t.value, a.value);
    if (!r.ok) { quoteMsg(r.message, "bad"); return; }
    quoteFilter = ""; quoteRefresh(r.message, "ok");
  });
  card.appendChild(add);

  /* List */
  const tools = el("div", "quote-tools-row");
  const search = el("input"); search.type = "search"; search.placeholder = "Search quotes"; search.value = quoteFilter;
  search.setAttribute("aria-label", "Search quotes");
  search.addEventListener("input", () => { quoteFilter = search.value; quoteShown = 40; drawList(); });
  tools.appendChild(search);
  card.appendChild(tools);
  const listBox = el("div", "quote-list"); listBox.id = "quoteList";
  card.appendChild(listBox);

  function drawList() {
    listBox.replaceChildren();
    const needle = quoteFilter.trim().toLowerCase();
    const all = ApexQuotes.list().filter(q => !needle || q.text.toLowerCase().includes(needle) || (q.author || "").toLowerCase().includes(needle));
    if (!all.length) { listBox.appendChild(el("p", "empty-state", needle ? "No quotes match that search." : "No quotes yet.")); return; }
    all.slice(0, quoteShown).forEach(q => {
      const row = el("div", "quote-row" + (q.source === "personal" ? " is-mine" : ""));
      if (quoteEditing === q.id) {
        const et = el("textarea"); et.rows = 2; et.value = q.text; et.maxLength = QUOTE_MAX_LENGTH; et.setAttribute("aria-label", "Edit quote text");
        const ea = el("input"); ea.value = q.author || ""; ea.maxLength = QUOTE_AUTHOR_MAX; ea.placeholder = "Author (optional)"; ea.setAttribute("aria-label", "Edit author");
        const acts = el("div", "quote-row-actions");
        acts.append(btn("Save", "", () => {
          const r = ApexQuotes.update(q.id, et.value, ea.value);
          if (!r.ok) { quoteMsg(r.message, "bad"); return; }
          quoteEditing = null; quoteRefresh(r.message, "ok");
        }), btn("Cancel", "secondary", () => { quoteEditing = null; drawList(); }));
        row.classList.add("is-editing"); row.append(et, ea, acts);
        listBox.appendChild(row);
        setTimeout(() => et.focus(), 0);
        return;
      }
      const copy = el("div", "quote-row-copy");
      copy.appendChild(el("p", "quote-row-text", `“${q.text}”`));
      const meta = [q.author || "No author", q.source === "personal" ? "Yours" : (q.edited ? "Default, edited" : "Default")];
      copy.appendChild(el("small", "", meta.join(" · ")));
      const acts = el("div", "quote-row-actions");
      acts.append(btn("Edit", "secondary", () => { quoteEditing = q.id; drawList(); }),
                  btn("Delete", "record-delete", async () => {
                    const mine = q.source === "personal";
                    const ok = await ApexDialog.confirm({ title: mine ? "Delete this quote?" : "Remove this default quote?", danger: mine, confirmLabel: mine ? "Delete quote" : "Remove",
                      message: mine ? "It is removed from your quotes on every device." : "You can bring it back with “Restore default quotes”.",
                      record: { label: `“${q.text}”`, lines: [q.author || "No author"] } });
                    if (!ok) return;
                    const r = ApexQuotes.remove(q.id);
                    quoteRefresh(r.message, r.ok ? "ok" : "bad");
                  }));
      row.append(copy, acts);
      listBox.appendChild(row);
    });
    if (all.length > quoteShown) listBox.appendChild(btn(`Show more (${all.length - quoteShown})`, "secondary quote-more", () => { quoteShown += 60; drawList(); }));
  }
  drawList();

  /* Restore, import, export */
  const actions = el("div", "settings-actions");
  actions.appendChild(btn("Restore default quotes", "secondary", async () => {
    const s = ApexQuotes.stats();
    if (!s.hidden && !s.edited) { quoteMsg("The default quotes are already as shipped.", "ok"); return; }
    if (!(await ApexDialog.confirm({ title: "Restore default quotes?", confirmLabel: "Restore",
      message: `Brings back ${s.hidden} removed and undoes ${s.edited} edited default quote${s.hidden + s.edited === 1 ? "" : "s"}. Your own quotes are not affected.` }))) return;
    const r = ApexQuotes.restoreDefaults();
    quoteRefresh(r.message, r.ok ? "ok" : "bad");
  }));
  const label = el("label", "file-import", "Import from a .txt file");
  label.setAttribute("for", "apexQuoteSettingsFile");
  const input = document.createElement("input");
  input.type = "file"; input.id = "apexQuoteSettingsFile"; input.accept = ".txt,text/plain"; input.hidden = true;
  input.addEventListener("change", () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { const r = ApexQuotes.import(String(reader.result || ""), "merge"); input.value = ""; quoteRefresh(r.message, r.ok ? "ok" : "bad"); };
    reader.onerror = () => { input.value = ""; quoteMsg("Could not read that file. Save it as plain UTF-8 text.", "bad"); };
    reader.readAsText(file, "utf-8");
  });
  actions.append(label, input);
  actions.appendChild(btn("Export my quotes", "secondary", () => {
    const personal = ApexQuotes.loadPersonal();
    if (!personal.length) { quoteMsg("You have no quotes of your own to export.", "bad"); return; }
    const text = personal.map(q => q.author ? `${q.text} | ${q.author}` : q.text).join("\n") + "\n";
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = `apex-quotes-${ApexDate.today()}.txt`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    quoteMsg(`${personal.length} of your quotes exported as a .txt file.`, "ok");
  }));
  card.appendChild(actions);
  card.appendChild(el("p", "muted-small", "Importing adds to your own quotes and skips duplicates. Format: one quote per line, as “Quote | Author”."));

  const msg = el("p", "form-message apex-data-msg", "");
  msg.id = "apexQuoteMsg"; msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
  card.appendChild(msg);

  if (existing && existing.parentNode === root) root.replaceChild(card, existing);
  else root.appendChild(card);
  if (previous && previous.text) quoteMsg(previous.text, previous.tone);
}
window.renderQuoteSettings = renderQuoteSettings;
