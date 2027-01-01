/* ==========================================
   APEX 5.1 — PLATFORM & DATA PORTABILITY

   1. Detect whether APEX is running in a native Tauri window or a browser.
   2. Full application backup / restore — versioned, validated, with a
      safety backup taken before anything is replaced, and a choice between
      merging and replacing.
   3. XP and level export / import on its own channel.
   4. Access to the automatic daily snapshots kept by ApexStore.

   Nothing leaves the device. There is no account and no network call.
   ========================================== */

/* ---------- Platform detection ---------- */
const APEX_PLATFORM = (function detectPlatform(){
  const isTauri = typeof window !== "undefined" &&
    (("__TAURI__" in window) || ("__TAURI_INTERNALS__" in window) ||
     /tauri\.localhost|^tauri:/.test(location.origin));
  const ua = navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isWindows = /Windows NT/.test(ua);
  const isMac = /Macintosh/.test(ua) && !isIOS;
  const touch = navigator.maxTouchPoints > 0;
  const standalone = !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  return { isTauri, isIOS, isWindows, isMac, touch, standalone,
           name: isTauri ? (isIOS ? "ios" : isWindows ? "windows" : isMac ? "macos" : "native")
                         : (standalone ? "pwa" : "browser") };
})();
window.APEX_PLATFORM = APEX_PLATFORM;

document.documentElement.dataset.platform = APEX_PLATFORM.name;
if (APEX_PLATFORM.isTauri) document.body.classList.add("apex-native");
if (APEX_PLATFORM.touch) document.body.classList.add("apex-touch");

/* Ask the browser not to evict APEX's storage. This matters most in an iOS
   WKWebView, where unpersisted origins are cleared under storage pressure —
   one of the few ways a user can genuinely lose data. */
if (navigator.storage && navigator.storage.persist){
  navigator.storage.persisted()
    .then(already => already ? true : navigator.storage.persist())
    .then(granted => { window.APEX_PERSISTED = !!granted; })
    .catch(() => {});
}

if (APEX_PLATFORM.isTauri){
  document.addEventListener("contextmenu", event => {
    if (event.target.closest("input, textarea")) return;
    event.preventDefault();
  });

  /* APEX opens full screen. F11 switches full screen on and off, so the
     window can be reached again (Alt+F4 still closes the app). */
  document.addEventListener("keydown", async event => {
    if (event.key !== "F11") return;
    event.preventDefault();
    try {
      const win = window.__TAURI__.window.getCurrentWindow();
      await win.setFullscreen(!(await win.isFullscreen()));
    } catch (err) { console.warn("APEX: could not toggle full screen —", err); }
  });
}

/* ---------- The keys that make up a backup ---------- */
const APEX_BACKUP_KEYS = [
  "apexTasks", "apexSessions", "apexStudyRecords", "apexTimerState",
  "apexHabits", "apexHabitLogs", "apexQuoteLibrary", "apexDailyQuote",
  "apexQuotePrefs", "apexEvents", "apexNotifyPrefs", "apexFitnessRecords",
  "apexWatch", "apexXPState", "apexXPLedger", "apexStadiumPrefs",
  "apexMonacoPrefs", "apexTestScores", "apexFinanceTx", "apexFinanceSettings",
  /* 5.6 */
  "apexSpecialDays", "apexSpecialDaysMeta", "apexQuoteDefaultEdits", "apexStudyMerge56",
  /* 5.7 */
  "apexDailyTargets", "apexTargetLog", "apexMonthlyTargets", "apexTestGoals", "apexClock", "apexWallpaper",
  /* 5.8: custom monthly targets, long-term goals, equipped cosmetics */
  "apexCustomTargets", "apexGoals", "apexCosmetics"
];
window.APEX_BACKUP_KEYS = APEX_BACKUP_KEYS;

/* Keys holding HISTORY, mergeable record by record. The value names the
   field that uniquely identifies a record. */
const APEX_MERGEABLE = {
  apexTasks:          "id",
  apexHabits:         "id",
  apexHabitLogs:      null,          // composite: habitId + date
  apexEvents:         "id",
  apexFitnessRecords: "id",
  apexXPLedger:       "id",
  apexTestScores:     "id",
  apexFinanceTx:      "id",
  apexSpecialDays:    "id",
  apexDailyTargets:   "id",
  apexTargetLog:      "id",
  apexMonthlyTargets: "id",
  apexCustomTargets:  "id",
  apexGoals:          "id"
};

/* The kind of value each key holds. Checked on import: a value that parses
   but has the wrong shape (a task list that is `null`, a score list that is an
   object) would, on REPLACE, overwrite real data with something the modules
   cannot use. "array" and "object" are strict; "object?" also allows null. */
const APEX_KEY_SHAPES = {
  apexTasks: "array", apexStudyRecords: "array", apexHabits: "array",
  apexHabitLogs: "array", apexQuoteLibrary: "array", apexEvents: "array",
  apexFitnessRecords: "array", apexXPLedger: "array", apexTestScores: "array",
  apexFinanceTx: "array", apexSpecialDays: "array",
  apexDailyTargets: "array", apexTargetLog: "array", apexMonthlyTargets: "array",
  apexTestGoals: "object?", apexClock: "object?", apexWallpaper: "object?",
  apexCustomTargets: "array", apexGoals: "array", apexCosmetics: "object?",
  apexXPState: "object", apexNotifyPrefs: "object",
  apexTimerState: "object?", apexQuotePrefs: "object?", apexDailyQuote: "object?",
  apexWatch: "object?", apexStadiumPrefs: "object?", apexMonacoPrefs: "object?",
  apexFinanceSettings: "object?", apexSpecialDaysMeta: "object?",
  apexQuoteDefaultEdits: "object?", apexStudyMerge56: "object?",
  apexSessions: "number"
};
const APEX_SHAPE_WORDS = { array: "a list", object: "an object", "object?": "an object", number: "a number" };
function apexShapeOk(value, want){
  const plain = v => v !== null && typeof v === "object" && !Array.isArray(v);
  switch (want){
    case "array":   return Array.isArray(value);
    case "object":  return plain(value);
    case "object?": return value === null || plain(value);
    case "number":  return (typeof value === "number" && Number.isFinite(value)) ||
                           (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)));
    default:        return true;
  }
}
/* A study record must at least have a calendar date and a number of minutes;
   the Study page sorts and sums on those and would fail on anything else. */
function apexStudyRecordOk(r){
  return !!r && typeof r === "object" && !Array.isArray(r) &&
    typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
    r.minutes !== null && r.minutes !== "" && r.minutes !== undefined &&
    Number.isFinite(Number(r.minutes)) && Number(r.minutes) >= 0;
}

const APEX_SCHEMA_VERSION = 2;
const APEX_APP_VERSION = "5.8";

/* ============================================================
   BUILDING A BACKUP
   ============================================================ */
function apexChecksum(payload){
  const subject = JSON.stringify({ ls: payload.localStorage, sr: payload.studyRecords });
  let h = 2166136261;
  for (let i = 0; i < subject.length; i++){ h ^= subject.charCodeAt(i); h = Math.imul(h, 16777619); }
  return { algorithm: "fnv1a-32", value: (h >>> 0).toString(16), length: subject.length };
}

function apexBuildBackup(){
  const data = {};
  const skipped = [];
  APEX_BACKUP_KEYS.forEach(key => {
    let raw = null;
    try { raw = localStorage.getItem(key); } catch (e) {}
    /* Fall back to the in-memory value, so a failing localStorage cannot
       silently produce an empty backup. */
    if (raw === null && window.ApexStore && ApexStore._mem.has(key)) {
      try { raw = JSON.stringify(ApexStore._mem.get(key)); } catch (e) {}
    }
    if (raw === null) return;

    /* A value that does not parse must never go into a backup. Exporting it
       verbatim would produce a file that this application's own validator
       refuses — so the user's "backup" would be unrestorable, and they would
       only find out at the moment they needed it. The live in-memory value
       is used instead where one exists; otherwise the key is omitted and
       named in the file, so the omission is visible rather than silent.
       The corrupt bytes themselves are already quarantined by ApexStore. */
    try { JSON.parse(raw); }
    catch (e) {
      let rescued = null;
      if (window.ApexStore && ApexStore._mem.has(key)) {
        try { rescued = JSON.stringify(ApexStore._mem.get(key)); } catch (err) {}
      }
      if (rescued !== null) { data[key] = rescued; skipped.push(`${key} (recovered from memory)`); return; }
      skipped.push(`${key} (unreadable, omitted)`);
      return;
    }
    data[key] = raw;
  });

  const study = (typeof studyRecords !== "undefined" && Array.isArray(studyRecords))
    ? studyRecords.map(r => { const c = { ...r }; delete c.id; return c; })
    : [];

  const payload = {
    format: "apex-backup",
    schemaVersion: APEX_SCHEMA_VERSION,
    version: APEX_SCHEMA_VERSION,          // 5.0 compatibility
    app: "APEX",
    appVersion: APEX_APP_VERSION,
    platform: APEX_PLATFORM.name,
    createdAt: new Date().toISOString(),
    createdDay: window.ApexDate ? ApexDate.today() : null,
    timezone: (Intl.DateTimeFormat().resolvedOptions().timeZone) || null,
    counts: { localStorageKeys: Object.keys(data).length, studyRecords: study.length },
    skipped,
    localStorage: data,
    studyRecords: study
  };
  payload.integrity = apexChecksum(payload);
  return payload;
}

function apexDownload(filename, text){
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function apexExportBackup(){
  const payload = apexBuildBackup();
  const stamp = window.ApexDate ? ApexDate.today() : new Date().toISOString().slice(0,10);
  const filename = `apex-backup-${stamp}.json`;
  apexDownload(filename, JSON.stringify(payload, null, 2));
  return { ...payload.counts, skipped: payload.skipped, filename };
}

/* ============================================================
   VALIDATION — a malformed file is rejected BEFORE anything is written
   ============================================================ */
function apexValidateBackup(parsed){
  const problems = [];
  if (!parsed || typeof parsed !== "object") return { ok: false, problems: ["The file is not a JSON object."], warnings: [], decoded: {}, counts: {} };
  if (parsed.format === "apex-xp")
    problems.push("This is an XP & level file, not a full backup. Import it from Progression → XP & LEVEL TRANSFER.");
  else if (parsed.format !== "apex-backup")
    problems.push("This is not an APEX backup file (missing the apex-backup marker).");

  const schema = Number(parsed.schemaVersion || parsed.version || 0);
  if (!Number.isFinite(schema) || schema < 1) problems.push("The backup has no readable schema version.");
  if (schema > APEX_SCHEMA_VERSION)
    problems.push(`This backup is schema v${schema}, but this copy of APEX understands up to v${APEX_SCHEMA_VERSION}. Update APEX first.`);

  if (!parsed.localStorage || typeof parsed.localStorage !== "object")
    problems.push("The backup contains no application data block.");

  const known = parsed.localStorage
    ? Object.keys(parsed.localStorage).filter(k => APEX_BACKUP_KEYS.includes(k))
    : [];
  if (parsed.localStorage && !known.length) problems.push("The backup contains no recognisable APEX data.");

  /* Every value must parse. One unreadable key fails the whole import — a
     half-restored backup is worse than a refused one. */
  const decoded = {};
  known.forEach(key => {
    try { decoded[key] = JSON.parse(parsed.localStorage[key]); }
    catch (e) { problems.push(`The "${key}" section is corrupt and could not be read.`); }
  });

  /* Every section must also be the right KIND of value, not merely parse. */
  Object.keys(decoded).forEach(key => {
    const want = APEX_KEY_SHAPES[key];
    if (want && !apexShapeOk(decoded[key], want))
      problems.push(`The "${key}" section does not hold ${APEX_SHAPE_WORDS[want]}, so it cannot be a real APEX data set.`);
  });

  if (parsed.studyRecords !== undefined && !Array.isArray(parsed.studyRecords))
    problems.push("The study records section is not a list.");
  else if (Array.isArray(parsed.studyRecords)){
    const bad = parsed.studyRecords.filter(r => !apexStudyRecordOk(r)).length;
    if (bad) problems.push(`${bad} of the ${parsed.studyRecords.length} study records are malformed (each needs a date and a number of minutes).`);
  }

  /* A checksum mismatch is a warning, not a refusal: someone who hand-edited
     a file to rescue something should still be able to import it, as long as
     they are told. */
  const warnings = [];
  if (parsed.integrity && parsed.integrity.algorithm === "fnv1a-32"){
    if (apexChecksum(parsed).value !== parsed.integrity.value)
      warnings.push("The integrity check does not match — this file may have been edited or truncated.");
  } else if (schema >= 2){
    warnings.push("This backup carries no integrity check.");
  }

  const counts = {
    keys: known.length,
    studyRecords: Array.isArray(parsed.studyRecords) ? parsed.studyRecords.length : 0,
    tasks: Array.isArray(decoded.apexTasks) ? decoded.apexTasks.length : 0,
    events: Array.isArray(decoded.apexEvents) ? decoded.apexEvents.length : 0,
    specialDays: Array.isArray(decoded.apexSpecialDays) ? decoded.apexSpecialDays.length : 0,
    fitness: Array.isArray(decoded.apexFitnessRecords) ? decoded.apexFitnessRecords.length : 0,
    habits: Array.isArray(decoded.apexHabits) ? decoded.apexHabits.length : 0,
    habitLogs: Array.isArray(decoded.apexHabitLogs) ? decoded.apexHabitLogs.length : 0,
    quotes: Array.isArray(decoded.apexQuoteLibrary) ? decoded.apexQuoteLibrary.length : 0,
    tests: Array.isArray(decoded.apexTestScores) ? decoded.apexTestScores.length : 0,
    finance: Array.isArray(decoded.apexFinanceTx) ? decoded.apexFinanceTx.length : 0,
    totalXP: (decoded.apexXPState && Number(decoded.apexXPState.totalXP)) || 0
  };

  return { ok: problems.length === 0, problems, warnings, decoded, counts, schema };
}

/* ============================================================
   RESTORE
   ============================================================ */
function apexSafetyBackup(reason){
  const payload = apexBuildBackup();
  if (window.ApexStore) ApexStore.snapshot(APEX_BACKUP_KEYS, reason || "pre-import");
  return payload;
}

function apexMergeArrays(key, existing, incoming){
  if (!Array.isArray(existing)) return { merged: incoming, added: incoming.length };
  if (!Array.isArray(incoming)) return { merged: existing, added: 0 };
  const idField = APEX_MERGEABLE[key];
  const fingerprint = r => {
    if (key === "apexHabitLogs") return `${r && r.habitId}|${r && r.date}`;
    if (idField && r && r[idField] !== undefined) return String(r[idField]);
    return JSON.stringify(r);
  };
  const seen = new Set(existing.map(fingerprint));
  const merged = existing.slice();
  let added = 0;
  incoming.forEach(r => {
    const fp = fingerprint(r);
    if (seen.has(fp)) return;
    seen.add(fp); merged.push(r); added++;
  });
  return { merged, added };
}

/* mode: "replace" | "merge" */
async function apexImportBackup(file, mode = "replace"){
  let text;
  try { text = await file.text(); }
  catch (e) { return { ok: false, message: "That file could not be read." }; }

  let parsed;
  try { parsed = JSON.parse(text); }
  catch (e) { return { ok: false, message: "That file is not valid JSON. Nothing was changed." }; }

  const check = apexValidateBackup(parsed);
  if (!check.ok)
    return { ok: false, message: "Import refused — nothing was changed.\n\n" + check.problems.join("\n") };

  const safety = apexSafetyBackup("pre-import");
  const report = [];

  try {
    if (mode === "merge"){
      Object.entries(check.decoded).forEach(([key, incoming]) => {
        if (APEX_MERGEABLE[key] !== undefined && Array.isArray(incoming)){
          const existing = ApexStore.read(key, []);
          const result = apexMergeArrays(key, existing, incoming);
          ApexStore.write(key, result.merged);
          if (result.added) report.push(`${key.replace(/^apex/, "")} +${result.added}`);
        } else if (key === "apexXPState"){
          /* XP is never merged arithmetically — adding two totals together
             would invent progression that was never earned. Keep the higher
             total; union the awarded maps so nothing can be re-awarded. */
          const existing = ApexStore.read(key, null) || {};
          const next = { ...existing, ...incoming };
          next.totalXP = Math.max(Number(existing.totalXP) || 0, Number(incoming.totalXP) || 0);
          next.awarded = { ...(existing.awarded || {}), ...(incoming.awarded || {}) };
          next.seeded = true;
          ApexStore.write(key, next);
          report.push(`XP kept at ${next.totalXP}`);
        } else {
          /* Preferences: only fill gaps when merging. */
          if (ApexStore.read(key, null) === null) ApexStore.write(key, incoming);
        }
      });
    } else {
      Object.entries(check.decoded).forEach(([key, value]) => ApexStore.write(key, value));
      report.push(`${check.counts.keys} data sets replaced`);
    }

    if (Array.isArray(parsed.studyRecords) && parsed.studyRecords.length){
      const n = await apexRestoreStudyRecords(parsed.studyRecords, mode);
      report.push(`${n} study records ${mode === "merge" ? "merged" : "restored"}`);
    }

    const warn = check.warnings.length ? "\n\nNote: " + check.warnings.join(" ") : "";
    return { ok: true, safety,
             message: `Import complete (${mode}). ${report.join(" · ") || "no changes needed"}.${warn}\n\nReloading…` };
  } catch (e){
    console.error("APEX import failed:", e);
    return { ok: false, safety,
             message: "The import failed partway through. Your pre-import snapshot is in the " +
                      "AUTOMATIC SNAPSHOTS list below — restore it from there. Error: " + e.message };
  }
}

/* Study records live in IndexedDB. "merge" adds what is not already there. */
function apexRestoreStudyRecords(records, mode = "replace"){
  /* Subject corrections applied to every imported record. */
  const SUBJECT_FIX = { marathi: "Hindi" };
  records = records.map(r => {
    const fixed = SUBJECT_FIX[String(r.subject || "").trim().toLowerCase()];
    return fixed ? { ...r, subject: fixed } : r;
  });
  return ApexStore.openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction("studyRecords", "readwrite");
    const store = tx.objectStore("studyRecords");
    let written = 0;
    const fp = r => `${r.date}|${r.subject}|${r.chapter}|${r.minutes}|${r.createdAt || ""}`;

    if (mode === "merge"){
      const all = store.getAll();
      all.onsuccess = () => {
        const seen = new Set((all.result || []).map(fp));
        records.forEach(r => {
          const copy = { ...r }; delete copy.id;
          if (seen.has(fp(copy))) return;
          seen.add(fp(copy)); store.add(copy); written++;
        });
      };
    } else {
      store.clear();
      records.forEach(r => { const copy = { ...r }; delete copy.id; store.add(copy); written++; });
    }

    tx.oncomplete = () => resolve(written);
    tx.onerror = () => reject(tx.error || new Error("study restore failed"));
    tx.onabort = () => reject(tx.error || new Error("study restore aborted"));
  }));
}

/* ============================================================
   XP AND LEVELS — SEPARATE CHANNEL
   ============================================================
   For the record: this did NOT exist in 4.7 or 5.0. Both were checked
   (backup/APEX-4.7-original.zip). This is new work built to the brief,
   not functionality recovered from the original.                       */
function apexBuildXPExport(){
  const state = ApexStore.read("apexXPState", null);
  const ledger = ApexStore.read("apexXPLedger", []);
  const progress = (window.APEXXP && APEXXP.progress) ? APEXXP.progress() : null;
  const payload = {
    format: "apex-xp",
    schemaVersion: 1,
    app: "APEX",
    appVersion: APEX_APP_VERSION,
    createdAt: new Date().toISOString(),
    createdDay: window.ApexDate ? ApexDate.today() : null,
    /* Derived values are exported for inspection but RECOMPUTED on import,
       so an edited level can never desynchronise from the XP total. */
    derived: progress ? { level: progress.level, totalXP: progress.total,
                          intoLevel: progress.into, levelNeeds: progress.need } : null,
    curve: (typeof APEX_XP !== "undefined") ? { base: APEX_XP.levels.base, step: APEX_XP.levels.step } : null,
    state, ledger,
    counts: { transactions: Array.isArray(ledger) ? ledger.length : 0,
              awardedKeys: state && state.awarded ? Object.keys(state.awarded).length : 0 }
  };
  payload.integrity = (() => {
    const s = JSON.stringify({ state, ledger });
    let h = 2166136261;
    for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return { algorithm: "fnv1a-32", value: (h >>> 0).toString(16) };
  })();
  return payload;
}

function apexExportXP(){
  const payload = apexBuildXPExport();
  const stamp = window.ApexDate ? ApexDate.today() : new Date().toISOString().slice(0,10);
  apexDownload(`apex-xp-${stamp}.json`, JSON.stringify(payload, null, 2));
  return payload.counts;
}

function apexValidateXP(parsed){
  const problems = [], warnings = [];
  if (!parsed || typeof parsed !== "object")
    return { ok: false, problems: ["Not a JSON object."], warnings, ledger: [], totalXP: 0 };
  if (parsed.format !== "apex-xp") problems.push("This is not an APEX XP export file.");
  if (Number(parsed.schemaVersion || 0) !== 1)
    problems.push(`Unsupported XP schema version: ${parsed.schemaVersion}.`);

  const state = parsed.state;
  if (!state || typeof state !== "object") problems.push("The file contains no XP state.");
  else {
    const total = Number(state.totalXP);
    if (!Number.isFinite(total)) problems.push("The XP total is not a number.");
    else if (total < 0) problems.push("The XP total is negative.");
    else if (total > 10000000) problems.push("The XP total is implausibly large — refusing to import.");
    if (state.awarded !== undefined &&
        (typeof state.awarded !== "object" || state.awarded === null || Array.isArray(state.awarded)))
      problems.push("The awarded-keys map is malformed.");
  }

  const ledger = parsed.ledger;
  if (ledger !== undefined && !Array.isArray(ledger)) problems.push("The transaction ledger is not a list.");

  let cleanLedger = [];
  if (Array.isArray(ledger)){
    cleanLedger = ledger.filter(t => t && typeof t.key === "string" && Number.isFinite(Number(t.amount)));
    if (cleanLedger.length !== ledger.length)
      warnings.push(`${ledger.length - cleanLedger.length} malformed transactions were dropped.`);
  }

  /* Does the declared level match the declared XP on this build's curve? */
  if (problems.length === 0 && parsed.derived && typeof xpProgress === "function"){
    const recomputed = xpProgress(Number(state.totalXP));
    if (parsed.derived.level !== undefined && recomputed.level !== parsed.derived.level)
      warnings.push(`The file says level ${parsed.derived.level}, but ${state.totalXP} XP is level ` +
                    `${recomputed.level} on this build's curve. The level has been recomputed from the XP.`);
  }

  return { ok: problems.length === 0, problems, warnings, state, ledger: cleanLedger,
           totalXP: state ? Number(state.totalXP) || 0 : 0 };
}

/* mode: "replace" takes the file's total; "keep-higher" never reduces. */
async function apexImportXP(file, mode = "replace"){
  let parsed;
  try { parsed = JSON.parse(await file.text()); }
  catch (e) { return { ok: false, message: "That file is not valid JSON. Nothing was changed." }; }

  const check = apexValidateXP(parsed);
  if (!check.ok)
    return { ok: false, message: "XP import refused — your progression was not touched.\n\n" + check.problems.join("\n") };

  apexSafetyBackup("pre-xp-import");

  const existing = ApexStore.read("apexXPState", null) || { totalXP: 0, awarded: {}, settings: {} };
  const incoming = check.state;

  const next = {
    v: 1,
    totalXP: mode === "keep-higher"
      ? Math.max(Number(existing.totalXP) || 0, Number(incoming.totalXP) || 0)
      : Math.max(0, Math.round(Number(incoming.totalXP) || 0)),
    settings: (incoming.settings && typeof incoming.settings === "object")
      ? incoming.settings : (existing.settings || {}),
    /* Union of both awarded maps: this is what stops a restored backup from
       re-awarding XP for work that was already counted. */
    awarded: { ...(existing.awarded || {}), ...(incoming.awarded || {}) },
    seeded: true
  };

  const existingLedger = ApexStore.read("apexXPLedger", []);
  let ledger = check.ledger;
  if (mode === "keep-higher" && Array.isArray(existingLedger)){
    const seen = new Set(existingLedger.map(t => t.id || t.key));
    ledger = existingLedger.concat(check.ledger.filter(t => !seen.has(t.id || t.key)));
  }

  if (!ApexStore.write("apexXPState", next) || !ApexStore.write("apexXPLedger", ledger.slice(-400)))
    return { ok: false, message: "Storage refused the write. Your previous progression is still in place." };

  const level = (typeof xpProgress === "function") ? xpProgress(next.totalXP).level : null;
  const warn = check.warnings.length ? "\n\nNote: " + check.warnings.join(" ") : "";
  return { ok: true,
           message: `Progression imported: ${next.totalXP.toLocaleString("en-IN")} XP` +
                    (level ? `, level ${level}` : "") +
                    ` · ${ledger.length} transactions.${warn}\n\nReloading…` };
}

/* ============================================================
   THE APEX DATA CARD (appended to the Progression page)
   ============================================================ */
function apexFileInput(id, accept, handler){
  const input = document.createElement("input");
  input.type = "file"; input.id = id; input.accept = accept; input.hidden = true;
  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try { await handler(file); }
    catch (e) { console.error("APEX import handler:", e); }
    input.value = "";
  });
  return input;
}

function apexSetMsg(text){
  const node = document.getElementById("apexDataMsg");
  if (node) node.textContent = text;
}
function apexSetXPMsg(text){
  const node = document.getElementById("apexXPDataMsg");
  if (node) node.textContent = text;
}

function renderBackupCard(){
  const root = document.getElementById("xpRoot");
  if (!root || typeof section !== "function") return;

  /* ---- 1. Full application data ---- */
  const card = section("APEX data — backup & restore");
  card.appendChild(el("p", "muted-small",
    `Running on: ${APEX_PLATFORM.name}. Everything is stored on this device only — ` +
    `there is no account and nothing is uploaded. The browser, the installed app and the iOS app each ` +
    `keep separate storage, so use a backup file to move between them. ` +
    `GitHub stores the source code, not your records.`));

  const actions = el("div", "apex-data-actions");
  actions.appendChild(btn("Export all data", "secondary", () => {
    try {
      const result = apexExportBackup();
      apexSetMsg(`Backup saved: ${result.localStorageKeys} data sets, ${result.studyRecords} study records.` +
        (result.skipped && result.skipped.length
          ? `\n! Could not include: ${result.skipped.join(", ")}` : ""));
    } catch (e){ apexSetMsg("Could not create the backup file: " + e.message); }
  }));

  const importLabel = el("label", "file-import", "Import data");
  importLabel.setAttribute("for", "apexImportFile");
  const importInput = apexFileInput("apexImportFile", ".json,application/json", async file => {
    /* Validate and SHOW the user what is in the file before anything is
       touched. Never a silent overwrite. */
    let parsed;
    try { parsed = JSON.parse(await file.text()); }
    catch (e) { apexSetMsg("That file is not valid JSON. Nothing was changed."); return; }
    const check = apexValidateBackup(parsed);
    if (!check.ok){ apexSetMsg("Import refused — nothing was changed.\n" + check.problems.join("\n")); return; }

    const c = check.counts;
    const details = [
      `${c.studyRecords} study records`, `${c.fitness} fitness records`, `${c.specialDays} special days`,
      `${c.events} old day-planner events (kept as an archive)`, `${c.tasks} tasks`,
      `${c.habits} habits, ${c.habitLogs} habit logs`, `${c.quotes} personal quotes`, `${c.totalXP.toLocaleString("en-IN")} XP`
    ].concat(check.warnings.map(w => "Warning: " + w));
    let mode = await ApexDialog.choose({
      title: "Import this backup?", details,
      record: { label: file.name || "Backup file", lines: [parsed.createdAt ? `Created ${new Date(parsed.createdAt).toLocaleString("en-IN")}` : ""] },
      options: [{ value: "merge", label: "Merge", hint: "adds anything missing and keeps everything you already have", primary: true },
                { value: "replace", label: "Replace", hint: "overwrites the data on this device with the backup", danger: true }]
    });
    if (mode === "replace" && !(await ApexDialog.confirm({ title: "Replace this device's data?", danger: true, confirmLabel: "Replace",
        message: "A safety copy of your current data is taken first and appears under Automatic snapshots." }))) mode = null;
    if (!mode) { apexSetMsg("Import cancelled. Nothing was changed."); return; }

    apexSetMsg(`Importing (${mode})…`);
    const result = await apexImportBackup(file, mode);
    apexSetMsg(result.message);
    if (result.ok) setTimeout(() => location.reload(), 2000);
  });
  actions.append(importLabel, importInput);
  card.appendChild(actions);

  const msg = el("p", "form-message apex-data-msg", "");
  msg.id = "apexDataMsg"; msg.setAttribute("role", "status");
  card.appendChild(msg);
  root.appendChild(card);

  /* ---- 2. XP and levels only ---- */
  const xpCard = section("XP & level transfer");
  xpCard.appendChild(el("p", "muted-small",
    "Progression on its own, without your study, fitness or calendar records. " +
    "The level is always recalculated from the XP total on import, so the two can never disagree."));

  const xpActions = el("div", "apex-data-actions");
  xpActions.appendChild(btn("Export XP & level", "secondary", () => {
    try {
      const counts = apexExportXP();
      apexSetXPMsg(`Exported ${counts.transactions} transactions and ${counts.awardedKeys} award keys.`);
    } catch (e){ apexSetXPMsg("Could not create the XP file: " + e.message); }
  }));

  const xpLabel = el("label", "file-import", "Import XP & level");
  xpLabel.setAttribute("for", "apexXPImportFile");
  const xpInput = apexFileInput("apexXPImportFile", ".json,application/json", async file => {
    let parsed;
    try { parsed = JSON.parse(await file.text()); }
    catch (e) { apexSetXPMsg("That file is not valid JSON. Your progression was not touched."); return; }
    const check = apexValidateXP(parsed);
    if (!check.ok){ apexSetXPMsg("Refused — progression untouched.\n" + check.problems.join("\n")); return; }

    const current = ApexStore.read("apexXPState", null);
    const currentXP = current ? Number(current.totalXP) || 0 : 0;
    const level = (typeof xpProgress === "function") ? xpProgress(check.totalXP).level : "?";

    const mode = await ApexDialog.choose({
      title: "Import XP & level?",
      record: { label: `${check.totalXP.toLocaleString("en-IN")} XP (level ${level}) · ${check.ledger.length} transactions`, lines: [`You have ${currentXP.toLocaleString("en-IN")} XP now`] },
      details: check.warnings.map(w => "Warning: " + w),
      options: [{ value: "keep-higher", label: "Keep the higher total", hint: "merges the transactions (safe)", primary: true },
                { value: "replace", label: "Replace", hint: "this device's progression becomes the file's", danger: true }]
    });
    if (!mode) { apexSetXPMsg("Import cancelled. Progression unchanged."); return; }
    if (mode === "replace" && check.totalXP < currentXP){
      if (!(await ApexDialog.confirm({ title: "Lower your XP?", danger: true, confirmLabel: "Replace",
          message: `Replacing would reduce your XP from ${currentXP.toLocaleString("en-IN")} to ${check.totalXP.toLocaleString("en-IN")}.` }))){
        apexSetXPMsg("Import cancelled. Progression unchanged."); return;
      }
    }

    apexSetXPMsg("Importing progression…");
    const result = await apexImportXP(file, mode);
    apexSetXPMsg(result.message);
    if (result.ok) setTimeout(() => location.reload(), 2000);
  });
  xpActions.append(xpLabel, xpInput);
  xpCard.appendChild(xpActions);

  const xpMsg = el("p", "form-message apex-data-msg", "");
  xpMsg.id = "apexXPDataMsg"; xpMsg.setAttribute("role", "status");
  xpCard.appendChild(xpMsg);
  root.appendChild(xpCard);

  /* ---- 3. Automatic snapshots ---- */
  const snapCard = section("Automatic snapshots");
  snapCard.appendChild(el("p", "muted-small",
    "APEX keeps a snapshot of your data once a day, and one before every import, in this " +
    "device's IndexedDB. The most recent 14 are kept. These are a safety net, not a " +
    "substitute for exporting a backup file."));
  const snapList = el("div", "apex-snapshots");
  snapList.id = "apexSnapshots";
  snapList.appendChild(el("p", "muted-small", "Loading…"));
  snapCard.appendChild(snapList);
  root.appendChild(snapCard);
  refreshSnapshotList();

  /* ---- 4. Storage health ---- */
  const health = ApexStore.health();
  const healthCard = section("Storage health");
  healthCard.appendChild(el("p", "muted-small",
    `localStorage: ${health.localStorageWorking ? "working" : "Not writeable"} · about ` +
    `${Math.round(health.approxBytesUsed / 1024)} KB used · ${health.knownKeys} data sets tracked · ` +
    `${health.pendingWrites} writes waiting to retry` +
    (window.APEX_PERSISTED ? " · storage marked persistent" : "")));
  if (!health.localStorageWorking || health.pendingWrites > 0){
    healthCard.appendChild(el("p", "form-message",
      "! Some writes could not be saved. Export a backup now. If storage is full, removing a " +
      "watch photo usually frees the most space."));
  }
  if (health.lastError) healthCard.appendChild(el("p", "muted-small", "Last error: " + health.lastError));
  root.appendChild(healthCard);
}

function refreshSnapshotList(){
  const host = document.getElementById("apexSnapshots");
  if (!host) return;
  ApexStore.listSnapshots().then(list => {
    host.replaceChildren();
    if (!list.length){ host.appendChild(el("p", "muted-small", "No snapshots yet. The first is taken today.")); return; }
    list.forEach(s => {
      const row = el("div", "apex-snapshot-row");
      const when = new Date(s.at).toLocaleString("en-IN", { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" });
      row.append(el("span", "", `${when} · ${s.reason} · ${s.keys} data sets`));
      row.appendChild(btn("Restore", "secondary", async () => {
        if (!(await ApexDialog.confirm({ title: "Restore this snapshot?", danger: true, confirmLabel: "Restore",
            message: "This replaces the data currently on this device. A safety copy of the current data is taken first.",
            record: { label: when, lines: [`${s.reason} · ${s.keys} data sets`] } }))) return;
        ApexStore.getSnapshot(s.id).then(snap => {
          if (!snap || !snap.data){ apexSetMsg("That snapshot could not be read."); return; }
          apexSafetyBackup("pre-snapshot-restore");
          Object.entries(snap.data).forEach(([key, raw]) => {
            try { ApexStore.write(key, JSON.parse(raw)); } catch (e) {}
          });
          apexSetMsg("Snapshot restored. Reloading…");
          setTimeout(() => location.reload(), 1500);
        });
      }));
      host.appendChild(row);
    });
  });
}

/* The Progression page rebuilds itself on every open, so re-append after it. */
(function hookBackupCard(){
  if (typeof renderXPPage !== "function") return;
  const original = renderXPPage;
  window.renderXPPage = function patchedRenderXPPage(){
    original.apply(this, arguments);
    /* 5.6: the quote library moved to Settings → Quotes. */
    try { renderBackupCard(); } catch (error){ console.error("Backup card:", error); }
  };
})();

window.apexExportBackup   = apexExportBackup;
window.apexImportBackup   = apexImportBackup;
window.apexBuildBackup    = apexBuildBackup;
window.apexValidateBackup = apexValidateBackup;
window.apexExportXP       = apexExportXP;
window.apexImportXP       = apexImportXP;
window.apexValidateXP     = apexValidateXP;
window.apexBuildXPExport  = apexBuildXPExport;

/* ============================================================
   THEMES  (Settings → Theme)

   A display preference for THIS device, so it is stored on its own and is not
   part of backups. A theme only sets an attribute on <html>; the colours are
   in modules.css. "default" removes the attribute: the original look.
   ============================================================ */
const APEX_THEME_KEY = "apexTheme";
const APEX_THEMES = [
  { id: "default",  name: "Default",  dots: ["#ef3340", "#3678ff"] },
  { id: "emerald",  name: "Emerald",  dots: ["#1fb36f", "#2aa6a0"] },
  { id: "violet",   name: "Violet",   dots: ["#a855f7", "#7c6cff"] },
  { id: "crimson",  name: "Crimson",  dots: ["#e11d48", "#f43f5e"] },
  { id: "graphite", name: "Graphite", dots: ["#6b7280", "#9ca3af"] },
  /* 5.6 reward themes: locked until owned (bought in the Apex Store, or
     unlocked by level or milestone). The five above stay free. */
  { id: "ocean",         name: "Ocean",         dots: ["#0ea5e9", "#22d3ee"], item: "theme-ocean" },
  { id: "sakura",        name: "Sakura",        dots: ["#f472b6", "#fb7185"], item: "theme-sakura" },
  { id: "solar",         name: "Solar",         dots: ["#f59e0b", "#f97316"], item: "theme-solar" },
  { id: "aurora",        name: "Aurora",        dots: ["#2dd4bf", "#a78bfa"], item: "theme-aurora" },
  { id: "arctic",        name: "Arctic",        dots: ["#7dd3fc", "#e0f2fe"], item: "theme-arctic" },
  { id: "midnight-gold", name: "Midnight Gold", dots: ["#eab308", "#facc15"], item: "theme-midnight-gold" },
  { id: "obsidian",      name: "Obsidian",      dots: ["#8b5cf6", "#18181b"], item: "theme-obsidian" },
  /* 5.8 reward themes */
  { id: "forest",        name: "Forest",        dots: ["#22c55e", "#84cc16"], item: "theme-forest" },
  { id: "nebula",        name: "Nebula",        dots: ["#e879f9", "#6366f1"], item: "theme-nebula" },
  { id: "copper",        name: "Copper",        dots: ["#d97745", "#b45309"], item: "theme-copper" },
  { id: "sapphire",      name: "Sapphire",      dots: ["#2563eb", "#cbd5e1"], item: "theme-sapphire" },
  { id: "lime",          name: "Cyber lime",    dots: ["#a3e635", "#2dd4bf"], item: "theme-lime" },
  { id: "prism",         name: "Prism",         dots: ["#f43f5e", "#22d3ee", "#a3e635"], item: "theme-prism" }
];
/* Items this device knows the player owns: the last list the server sent
   (cached by progression.js). Used only to decide what may be shown. */
function apexOwnsItem(itemId){
  if (!itemId) return true;
  /* Once the rewards module has loaded it decides (signed in, this device
     linked, and the cache belongs to this account). */
  if (window.ApexProgression && typeof ApexProgression.owns === "function") return ApexProgression.owns(itemId);
  try {
    /* Early in start-up: the cache must belong to the signed-in account.
       5.7: matched on the account id in the session, not the Player ID in
       the profile, which may not have loaded yet. Only the signed-in
       player's items count: another player on this device, or nobody
       signed in, sees the free themes only. */
    const c = JSON.parse(localStorage.getItem("apexProgressionCache") || "null");
    const s = JSON.parse(localStorage.getItem("apexCloudSession") || "null");
    const me = s && s.user && s.user.id;
    if (!c || !me || c.user !== me) return false;
    return !!(c.data && Array.isArray(c.data.owned) && c.data.owned.some(o => o.id === itemId));
  } catch (e) { return false; }
}
function apexThemeAllowed(id){
  const t = APEX_THEMES.find(x => x.id === id);
  return !!t && apexOwnsItem(t.item);
}
function apexApplyTheme(id){
  const root = document.documentElement;
  if (!id || id === "default") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", id);
}
/* 5.8: the theme is part of the synced cosmetics (apexCosmetics.theme), so
   it follows you to your other devices. The device copy (apexTheme) is
   still written, and used before the synced copy has arrived. */
function apexGetTheme(){
  try {
    const c = window.ApexStore ? ApexStore.read("apexCosmetics", null) : null;
    if (c && typeof c.theme === "string" && apexThemeAllowed(c.theme)) return c.theme;
  } catch (e) {}
  try { const v = localStorage.getItem(APEX_THEME_KEY); if (apexThemeAllowed(v)) return v; } catch (e) {}
  return "default";
}
function apexSetTheme(id){
  if (!apexThemeAllowed(id)) return false;
  apexApplyTheme(id);
  try { localStorage.setItem(APEX_THEME_KEY, id); } catch (e) { /* applies for this session only */ }
  try { if (window.ApexCosmetics) ApexCosmetics._save({ theme: id }); } catch (e) {}
  return true;
}
apexApplyTheme(apexGetTheme());

/* ============================================================
   SETTINGS PAGE  (Home → Settings)

   A quiet front door to the SAME export / import code the Progression page
   uses — same file format, same validator, same merge / replace logic, same
   safety snapshot. Nothing here reimplements that.

   No pop-ups: results appear in a status line on the page, and an import is
   reviewed inline before anything is touched.

     1. choose a file           -> read and validated, NOTHING written yet
     2. review what it holds    -> merge (default, keeps everything) or replace
     3. replace needs a second, explicit click
     4. a safety snapshot is taken, the data is applied, the app reloads once
        (the modules hold their records in memory) and Settings reopens with
        the outcome, so the result is never lost to the reload.
   ============================================================ */
const APEX_IMPORT_MAX_BYTES = 64 * 1024 * 1024;     // far larger than any real backup
const APEX_NOTICE_KEY = "apexSettingsNotice";       // sessionStorage: survives the reload, never exported
let apexStaged = null;                              // { file, parsed, check } - validated, not yet applied

function apexSettingsMsg(text, tone){
  const node = document.getElementById("apexSettingsMsg");
  if (!node) return;
  node.textContent = text || "";
  node.className = "settings-msg" + (tone ? " " + tone : "");
}

function apexSettingsExport(){
  try {
    const r = apexExportBackup();
    apexSettingsMsg(
      `Exported ${r.filename}: ${r.localStorageKeys} data sets, ${r.studyRecords} study records.` +
      (r.skipped && r.skipped.length ? `\nNot fully included: ${r.skipped.join(", ")}` : ""),
      r.skipped && r.skipped.length ? "bad" : "ok");
  } catch (e){
    apexSettingsMsg("Could not create the backup file: " + e.message, "bad");
  }
}

/* Step 1: read + validate. Writes nothing. */
async function apexSettingsStage(file){
  apexStaged = null;
  const review = document.getElementById("apexSettingsReview");
  if (review){ review.hidden = true; review.replaceChildren(); }

  if (!file.size){ apexSettingsMsg("That file is empty. Nothing was changed.", "bad"); return; }
  if (file.size > APEX_IMPORT_MAX_BYTES){
    apexSettingsMsg("That file is far too large to be an APEX backup. Nothing was changed.", "bad"); return;
  }
  let text;
  try { text = await file.text(); }
  catch (e){ apexSettingsMsg("That file could not be read. Nothing was changed.", "bad"); return; }

  let parsed;
  try { parsed = JSON.parse(text); }
  catch (e){ apexSettingsMsg("That file is not valid JSON, so it is not an APEX backup. Nothing was changed.", "bad"); return; }

  const check = apexValidateBackup(parsed);
  if (!check.ok){
    apexSettingsMsg("Import refused. Nothing was changed.\n" + check.problems.join("\n"), "bad"); return;
  }
  apexStaged = { file, parsed, check };
  apexSettingsMsg("");
  apexSettingsShowReview("choose");
}

/* Step 2 and 3: the inline review. stage is "choose" or "confirm-replace". */
function apexSettingsShowReview(stage){
  const review = document.getElementById("apexSettingsReview");
  if (!review || !apexStaged) return;
  const { file, parsed, check } = apexStaged, c = check.counts;
  review.replaceChildren();

  review.appendChild(el("h4", "", "Ready to import"));
  review.appendChild(el("p", "settings-file", file.name));
  const when = parsed.createdAt && !isNaN(new Date(parsed.createdAt))
    ? new Date(parsed.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;
  const meta = [when && "created " + when, parsed.appVersion && "APEX " + parsed.appVersion, parsed.platform].filter(Boolean).join(" · ");
  if (meta) review.appendChild(el("p", "settings-meta", meta));

  const facts = [
    [c.studyRecords, "study records"], [c.tests, "test scores"], [c.tasks, "tasks"],
    [c.habits, "habits"], [c.habitLogs, "habit logs"], [c.fitness, "fitness records"],
    [c.specialDays, "special days"], [c.events, "archived planner events"], [c.finance, "finance entries"], [c.quotes, "personal quotes"]
  ].filter(f => f[0] > 0);
  if (c.totalXP > 0) facts.push([c.totalXP.toLocaleString("en-IN"), "XP"]);
  const list = el("ul", "settings-facts");
  if (facts.length) facts.forEach(([n, label]) => { const li = el("li"); li.append(el("strong", "", String(n)), " " + label); list.appendChild(li); });
  else list.appendChild(el("li", "", "settings and preferences only"));
  review.appendChild(list);

  if (check.warnings.length) review.appendChild(el("p", "settings-warn", check.warnings.join(" ")));

  const actions = el("div", "settings-actions");
  if (stage === "confirm-replace"){
    review.appendChild(el("p", "settings-warn",
      "Replace overwrites the matching data on this device with what is in this file. Data sets the file " +
      "does not contain are left alone. A snapshot of your current data is saved first and can be restored from " +
      "Progression → AUTOMATIC SNAPSHOTS."));
    actions.append(
      btn("Yes, replace my data", "record-delete", () => apexSettingsApply("replace")),
      btn("Go back", "secondary", () => apexSettingsShowReview("choose")));
  } else {
    review.appendChild(el("p", "settings-help",
      "Merge adds only what is missing and keeps everything you have now. " +
      "Your current data is saved as a snapshot before anything changes."));
    actions.append(
      btn("Merge — keep my data", "", () => apexSettingsApply("merge")),
      btn("Replace…", "secondary", () => apexSettingsShowReview("confirm-replace")),
      btn("Cancel", "secondary", apexSettingsCancel));
  }
  review.appendChild(actions);
  review.hidden = false;
}

function apexSettingsCancel(){
  apexStaged = null;
  const review = document.getElementById("apexSettingsReview");
  if (review){ review.hidden = true; review.replaceChildren(); }
  apexSettingsMsg("Import cancelled. Nothing was changed.");
}

/* Step 4: apply. apexImportBackup re-validates, takes the safety snapshot,
   and writes. */
async function apexSettingsApply(mode){
  const staged = apexStaged;
  if (!staged) return;
  const review = document.getElementById("apexSettingsReview");
  if (review) review.querySelectorAll("button").forEach(b => { b.disabled = true; });
  apexSettingsMsg(`Importing (${mode})…`);

  let result;
  try { result = await apexImportBackup(staged.file, mode); }
  catch (e){ result = { ok: false, message: "The import failed: " + e.message }; }

  apexStaged = null;
  if (review){ review.hidden = true; review.replaceChildren(); }

  if (!result.ok){ apexSettingsMsg(result.message, "bad"); return; }

  const outcome = result.message.replace(/\s*Reloading…\s*$/, "").trim();
  try { sessionStorage.setItem(APEX_NOTICE_KEY, outcome); } catch (e) { /* the on-screen message still shows */ }
  apexSettingsMsg(outcome + "\nReloading…", "ok");
  setTimeout(() => location.reload(), 1500);
}

function renderSettings(){
  const root = document.getElementById("settingsRoot");
  if (!root) return;
  apexStaged = null;
  root.replaceChildren();

  const themeCard = el("div", "card"); themeCard.id = "settingsTheme";
  themeCard.appendChild(el("h3", "", "Theme"));
  themeCard.appendChild(el("p", "muted-small", "Changes how APEX looks on this device. Applies instantly."));
  const group = el("div", "theme-options");
  group.setAttribute("role", "radiogroup"); group.setAttribute("aria-label", "Theme");
  const current = apexGetTheme();
  APEX_THEMES.forEach(t => {
    const b = el("button", "theme-option"); b.type = "button";
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(t.id === current)); b.dataset.theme = t.id;
    const dots = el("span", "theme-dots"); t.dots.forEach(c => { const d = el("i"); d.style.background = c; dots.appendChild(d); });
    const locked = !apexOwnsItem(t.item);
    b.append(dots, t.name);
    if (locked) {
      b.classList.add("is-locked"); b.setAttribute("aria-disabled", "true");
      b.title = "Locked — earn or buy it in the Apex Store. You can preview it there.";
      b.appendChild(el("span", "theme-lock", "🔒"));
    }
    b.addEventListener("click", () => {
      if (locked) { if (window.apexOpenPage) { apexOpenPage("rewards"); if (window.ApexProgression) ApexProgression.showTab("store"); } return; }
      apexSetTheme(t.id);
      group.querySelectorAll(".theme-option").forEach(o => o.setAttribute("aria-checked", String(o === b)));
    });
    group.appendChild(b);
  });
  themeCard.appendChild(group);
  root.appendChild(themeCard);

  const card = el("div", "card"); card.id = "settingsData";
  card.appendChild(el("h3", "", "Export & import"));
  card.appendChild(el("p", "muted-small",
    "Save a complete copy of this device’s APEX data as a file, or restore from one. The file stays on this device (it is never uploaded), and no connection is needed. " +
    "A backup holds your study records, test scores, tasks, habits, fitness, special days, finance, quotes, XP and preferences."));

  const actions = el("div", "settings-actions");
  actions.appendChild(btn("Export data", "secondary", apexSettingsExport));
  const label = el("label", "file-import", "Import data");
  label.setAttribute("for", "apexSettingsImportFile");
  const input = apexFileInput("apexSettingsImportFile", ".json,application/json", async file => {
    try { await apexSettingsStage(file); }
    catch (e){ console.error("APEX settings import:", e); apexSettingsMsg("That file could not be checked. Nothing was changed.", "bad"); }
  });
  actions.append(label, input);
  card.appendChild(actions);

  const msg = el("p", "settings-msg", "");
  msg.id = "apexSettingsMsg"; msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
  card.appendChild(msg);

  const review = el("div", "settings-review");
  review.id = "apexSettingsReview"; review.hidden = true;
  card.appendChild(review);
  root.appendChild(card);

  /* 5.6: quote management lives here. */
  try { if (typeof renderQuoteSettings === "function") renderQuoteSettings(root); }
  catch (error){ console.error("Quote settings:", error); }
}

/* "Manage quotes" on the Home card opens Settings at the Quotes section. */
document.addEventListener("click", event => {
  const opener = event.target.closest && event.target.closest("[data-settings-section]");
  if (!opener) return;
  const id = "settings" + opener.dataset.settingsSection.charAt(0).toUpperCase() + opener.dataset.settingsSection.slice(1);
  setTimeout(() => { const target = document.getElementById(id); if (target) target.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
});

/* After an import the page reloads once. Reopen Settings and show how it went. */
(function apexRestoreSettingsNotice(){
  let note = null;
  try { note = sessionStorage.getItem(APEX_NOTICE_KEY); sessionStorage.removeItem(APEX_NOTICE_KEY); } catch (e) {}
  if (!note) return;
  window.addEventListener("load", () => {
    try { window.apexOpenPage("settings"); apexSettingsMsg(note, "ok"); }
    catch (e) { console.warn("APEX: could not reopen Settings after import", e); }
  });
})();

window.renderSettings = renderSettings;
