/* ==========================================
   APEX 5.7 — PYQ LIBRARY FROM A GOOGLE DRIVE FOLDER

   Put PDFs in the shared folder and they appear in the library. No commands.

   How it works
     * The folder is shared "Anyone with the link can view", so APEX can read
       its list of files with the Drive API key it already uses for
       downloads. Each device reads the folder itself.
     * The folder: pyqDriveFolder in cloud-config.js, or the one saved by the
       admin inside APEX (stored on the server, so every player gets it).
     * Layout:   JEE Main / 2024 / file.pdf
                 JEE Advanced / 2023 / Paper 1.pdf
                 Topic-wise / Physics / Rotation / file.pdf
       The top folder is the exam, the next the year (or, under Topic-wise,
       the subject, then the topic). A subject or session is taken from the
       file name only when the name says it plainly (Physics, Chemistry,
       Maths; Shift 1; January). Nothing is guessed: a detail that cannot be
       read is left empty and marked, and the admin can correct it.
     * Every sync compares with the last one: new files are added, changed
       files are marked updated (a downloaded copy shows "newer version in
       Drive"), and files gone from the folder are marked removed, never
       silently dropped. A paper downloaded before it was removed can still
       be opened until you remove the copy.
     * Each file is indexed once, by its Drive file id, however often it is
       seen, renamed or moved between folders.
     * A failed sync changes nothing: the last good list stays, the error is
       shown, and APEX retries after 1, 2, 5 and then every 15 minutes.

   Device storage (not synced, not in backups): apexPyqDrive.
   ========================================== */
(() => {
  const CFG = window.APEX_CLOUD_CONFIG || {};
  const KEY = "apexPyqDrive", SETTINGS_KEY = "apexPyqShared";
  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const API = "https://www.googleapis.com/drive/v3/files";
  const read = (k, f) => (window.ApexStore ? ApexStore.read(k, f) : f);
  const write = (k, v) => (window.ApexStore ? ApexStore.write(k, v) : false);
  const MAX_FILES = 5000, MAX_FOLDERS = 400;

  /* ---------- the folder ---------- */
  const idFrom = v => { const s = String(v || "").trim(); const m = s.match(/folders\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/) || s.match(/^([A-Za-z0-9_-]{10,200})$/); return m ? m[1] : ""; };
  const shared = () => { const s = read(SETTINGS_KEY, null); return s && typeof s === "object" ? s : {}; };
  function folderId() { return idFrom(CFG.pyqDriveFolder) || idFrom(shared().folder) || ""; }
  const folderSource = () => (idFrom(CFG.pyqDriveFolder) ? "config" : idFrom(shared().folder) ? "server" : "");

  /* Shared settings and corrections from the server (public, read-only). */
  async function loadShared() {
    if (!(window.ApexCloud && ApexCloud.enabled) || navigator.onLine === false) return shared();
    const http = ApexCloud._internal.http, auth = !!ApexCloud.status().signedIn;
    const next = { ...shared() };
    try {
      const rows = await http("GET", "/rest/v1/apex_settings?select=key,value&key=eq.pyq_folder_id", undefined, { auth });
      if (Array.isArray(rows)) next.folder = rows[0] ? rows[0].value : "";
    } catch (e) { /* older server without 5.7 tables: keep what we had */ }
    try {
      const ov = await http("GET", "/rest/v1/pyq_overrides?select=*", undefined, { auth });
      if (Array.isArray(ov)) next.overrides = Object.fromEntries(ov.map(o => [o.drive_file_id, o]));
    } catch (e) {}
    try { if (auth) next.admin = !!(await ApexCloud._internal.rpc("apex_is_admin", {})); } catch (e) { next.admin = false; }
    next.at = new Date().toISOString();
    write(SETTINGS_KEY, next);
    return next;
  }

  /* ---------- reading metadata from the path, never guessing ---------- */
  const SUBJECTS = [[/\bphysics\b|\bphy\b/i, "Physics"], [/\bchemistry\b|\bchem\b/i, "Chemistry"], [/\bmath(s|ematics)?\b/i, "Mathematics"], [/\bbiology\b|\bbio\b/i, "Biology"]];
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function examName(folder) {
    const f = String(folder || "").trim();
    if (/jee[\s_-]*main/i.test(f)) return "JEE Main";
    if (/jee[\s_-]*adv/i.test(f)) return "JEE Advanced";
    if (/topic/i.test(f)) return "Topic-wise";
    return f || null;
  }
  function parse(path, name, mime) {
    const base = name.replace(/\.[a-z0-9]{1,5}$/i, "");
    const exam = examName(path[0]);
    const out = { exam, year: null, subject: null, topic: null, session: null, title: base, fileType: /pdf/i.test(mime) || /\.pdf$/i.test(name) ? "PDF" : (name.match(/\.([a-z0-9]{1,5})$/i) || [, "File"])[1].toUpperCase(), uncertain: [] };
    if (exam === "Topic-wise") {
      out.subject = path[1] ? (SUBJECTS.find(([re]) => re.test(path[1])) || [null, path[1].trim()])[1] : null;
      out.topic = path[2] ? path[2].trim() : null;
      const ys = base.match(/\b(19[89]\d|20\d{2})\b/g) || []; if (ys.length === 1) out.year = Number(ys[0]);   // a range like 2019-2024 is not one year
      if (!out.subject) out.uncertain.push("subject");
      if (!out.topic) out.uncertain.push("topic");
    } else {
      const fy = path[1] && /^(19[89]\d|20\d{2})$/.test(path[1].trim()) ? Number(path[1].trim()) : null;
      const ny = base.match(/\b(19[89]\d|20\d{2})\b/g) || [];
      out.year = fy || (ny.length === 1 ? Number(ny[0]) : null);
      if (!out.year) out.uncertain.push("year");
      const s = SUBJECTS.find(([re]) => re.test(base)); out.subject = s ? s[1] : null;
      const shift = base.match(/\bshift[\s_-]*(\d)\b/i), mon = MONTHS.find(m => new RegExp(`\\b${m}|\\b${m.slice(0, 3)}\\b`, "i").test(base)), paper = base.match(/\bpaper[\s_-]*(\d)\b/i);
      out.session = [mon, shift ? `Shift ${shift[1]}` : null, paper ? `Paper ${paper[1]}` : null].filter(Boolean).join(", ") || null;
      if (!exam) out.uncertain.push("exam");
    }
    if (!path.length) out.uncertain.push("folder");
    return out;
  }

  /* ---------- talking to Drive ---------- */
  async function listChildren(folder, apiKey) {
    const out = []; let token = "";
    do {
      const q = encodeURIComponent(`'${folder}' in parents and trashed = false`);
      const url = `${API}?q=${q}&fields=${encodeURIComponent("nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum)")}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${encodeURIComponent(apiKey)}` + (token ? `&pageToken=${encodeURIComponent(token)}` : "");
      let res;
      try { res = await fetchWithTimeout(url, 20000); }
      catch (e) { throw Object.assign(new Error("Could not reach Google Drive. Check your connection."), { code: "network" }); }
      if (!res.ok) {
        let reason = ""; try { const j = await res.json(); reason = (j.error && (j.error.message || (j.error.errors && j.error.errors[0] && j.error.errors[0].reason))) || ""; } catch (e) {}
        const msg = res.status === 404 ? "Google Drive could not find the PYQ folder. Check the folder link, and that it is shared as “Anyone with the link can view”."
          : res.status === 403 ? `Google Drive refused the request${reason ? ` (${reason})` : ""}. Check that the API key allows the Google Drive API, and that the folder is shared as “Anyone with the link can view”.`
          : res.status === 400 ? `Google Drive did not accept the request${reason ? ` (${reason})` : ""}. Check the folder link and the API key.`
          : `Google Drive answered with an error (${res.status}).`;
        throw Object.assign(new Error(msg), { code: res.status === 429 || res.status >= 500 ? "retry" : "config", status: res.status });
      }
      const j = await res.json();
      (j.files || []).forEach(f => out.push(f));
      token = j.nextPageToken || "";
    } while (token);
    return out;
  }
  async function fetchWithTimeout(url, ms) {
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), ms) : null;
    try { return await fetch(url, { signal: ctl ? ctl.signal : undefined }); } finally { if (t) clearTimeout(t); }
  }
  /* Every file under the folder, with the names of the folders above it. */
  async function walk(root, apiKey) {
    const files = [], queue = [{ id: root, path: [] }], seen = new Set([root]);
    let folders = 0;
    while (queue.length) {
      const f = queue.shift(); folders++;
      if (folders > MAX_FOLDERS) throw Object.assign(new Error(`The PYQ folder has more than ${MAX_FOLDERS} subfolders; only that many are read.`), { code: "config" });
      const kids = await listChildren(f.id, apiKey);
      kids.forEach(k => {
        if (k.mimeType === FOLDER_MIME) { if (!seen.has(k.id)) { seen.add(k.id); queue.push({ id: k.id, path: f.path.concat(k.name) }); } }
        else files.push({ ...k, path: f.path });
      });
      if (files.length > MAX_FILES) break;
    }
    return files.slice(0, MAX_FILES);
  }

  /* ---------- the index on this device ---------- */
  const index = () => { const x = read(KEY, null); return x && typeof x === "object" && x.files ? x : { files: {}, at: null, lastAttempt: null, lastError: "", folder: "" }; };
  let running = null, retryTimer = null, failures = 0, keepFn = () => false;
  const listeners = new Set();
  const emit = () => listeners.forEach(fn => { try { fn(status()); } catch (e) {} });

  function sync(opts = {}) {
    if (running) return running;
    running = (async () => {
      const apiKey = CFG.pyqDriveApiKey;
      const idx = index();
      if (!apiKey) return finish(idx, { ok: false, code: "config", message: "Drive sync needs the Drive API key in cloud-config.js (pyqDriveApiKey)." });
      try { await loadShared(); } catch (e) {}
      const f2 = folderId();
      if (!f2) return finish(idx, { ok: false, code: "nofolder", message: "No PYQ folder is set yet." });
      if (navigator.onLine === false) return finish(idx, { ok: false, code: "offline", message: "Offline. Showing the library from the last sync." });
      idx.lastAttempt = new Date().toISOString(); emit();
      try {
        const found = await walk(f2, apiKey);
        const now = new Date().toISOString();
        /* A different folder means a different library: start a fresh index,
           but keep entries for papers downloaded on this device. */
        if (idx.folder && idx.folder !== f2) Object.values(idx.files).forEach(e => { if (!e.removedAt) e.removedAt = now; e.removedReason = "folder changed"; });
        idx.folder = f2;
        const seen = new Set(); let added = 0, changed = 0, removed = 0, skipped = 0, restored = 0;
        found.forEach(file => {
          const isPdf = /pdf/i.test(file.mimeType) || /\.pdf$/i.test(file.name);
          if (!isPdf) { skipped++; return; }
          seen.add(file.id);
          const meta = parse(file.path, file.name, file.mimeType);
          const prev = idx.files[file.id];
          const entry = { id: file.id, name: file.name, path: file.path, mime: file.mimeType, size: Number(file.size) || null,
                          modifiedTime: file.modifiedTime || null, md5: file.md5Checksum || null, ...meta,
                          firstSeen: prev ? prev.firstSeen : now, lastSeen: now, changedAt: prev ? prev.changedAt || null : null };
          if (!prev) added++;
          else {
            if (prev.removedAt) restored++;
            if ((prev.md5 && file.md5Checksum && prev.md5 !== file.md5Checksum) || (prev.modifiedTime && file.modifiedTime && prev.modifiedTime !== file.modifiedTime)) { entry.changedAt = now; changed++; }
          }
          idx.files[file.id] = entry;
        });
        Object.values(idx.files).forEach(e => { if (!seen.has(e.id) && !e.removedAt) { e.removedAt = now; removed++; } });
        /* Forget long-gone files that were never downloaded here (after 90 days). */
        const cutoff = Date.now() - 90 * 86400000;
        Object.keys(idx.files).forEach(id => { const e = idx.files[id]; if (e.removedAt && Date.parse(e.removedAt) < cutoff && !((opts.keep || keepFn)(id))) delete idx.files[id]; });
        idx.at = now; idx.lastError = ""; idx.lastResult = { added, changed, removed, restored, skipped, total: seen.size };
        failures = 0; clearTimeout(retryTimer);
        return finish(idx, { ok: true, ...idx.lastResult });
      } catch (e) {
        idx.lastError = e.message || String(e);
        if (e.code === "network" || e.code === "retry") scheduleRetry();
        return finish(idx, { ok: false, code: e.code || "error", message: idx.lastError });
      }
    })();
    return running;
  }
  function finish(idx, result) {
    if (result.ok || result.code !== "offline") write(KEY, idx);
    running = null; emit();
    try { window.dispatchEvent(new CustomEvent("apex:pyq-synced", { detail: result })); } catch (e) {}
    return result;
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    const delays = [1, 2, 5, 15], wait = delays[Math.min(failures, delays.length - 1)] * 60000;
    failures++;
    retryTimer = setTimeout(() => sync(), wait);
  }

  /* Papers for the library: the index with corrections applied. */
  function papers() {
    const idx = index(), ov = shared().overrides || {};
    return Object.values(idx.files).map(e => {
      const o = ov[e.id] || {};
      const exam = o.exam || e.exam || "Other", year = o.year || e.year || null, subject = o.subject || e.subject || null, topic = o.topic || e.topic || null;
      const uncertain = (e.uncertain || []).filter(k => (k === "folder" ? !o.exam : !o[k]));
      return { id: "drive:" + e.id, drive_file_id: e.id, source: "drive", exam, year, subject, topic, session: e.session, title: o.title || e.title,
               paper_type: e.fileType === "PDF" ? null : e.fileType, size_bytes: e.size, modifiedTime: e.modifiedTime, changedAt: e.changedAt,
               removed: !!e.removedAt, removedAt: e.removedAt || null, hidden: !!o.hidden, corrected: !!(o.exam || o.year || o.subject || o.topic || o.title),
               uncertain, path: e.path, name: e.name };
    });
  }
  function status() {
    const idx = index();
    return { folder: folderId(), folderSource: folderSource(), at: idx.at, lastAttempt: idx.lastAttempt, lastError: idx.lastError, running: !!running,
             result: idx.lastResult || null, admin: !!shared().admin, apiKey: !!CFG.pyqDriveApiKey };
  }

  /* ---------- admin: the folder, and corrections ---------- */
  async function setFolder(link) {
    const id = idFrom(link);
    if (!id) return { ok: false, message: "Paste the folder's link from Google Drive (it contains /folders/…)." };
    try {
      const r = await ApexCloud._internal.rpc("apex_set_setting", { p_key: "pyq_folder_id", p_value: id });
      if (!r || !r.ok) return { ok: false, message: r && r.reason === "not_admin" ? "Only the APEX admin can change the PYQ folder." : "The folder could not be saved." };
      write(SETTINGS_KEY, { ...shared(), folder: id });
      return { ok: true, message: "Folder saved for every player. Syncing…" };
    } catch (e) { return { ok: false, message: "The folder could not be saved: " + (e.message || e) }; }
  }
  async function setOverride(fileId, v) {
    try {
      const r = await ApexCloud._internal.rpc("pyq_set_override", { p_file: fileId, p_exam: v.exam || "", p_year: v.year ? Number(v.year) : null,
        p_subject: v.subject || "", p_topic: v.topic || "", p_title: v.title || "", p_hidden: !!v.hidden });
      if (!r || !r.ok) return { ok: false, message: r && r.reason === "not_admin" ? "Only the APEX admin can correct papers." : "The correction could not be saved." };
      await loadShared();
      return { ok: true };
    } catch (e) { return { ok: false, message: "The correction could not be saved: " + (e.message || e) }; }
  }

  /* ---------- when to sync ---------- */
  const stale = mins => { const a = index().at; return !a || Date.now() - Date.parse(a) > mins * 60000; };
  window.addEventListener("online", () => { if (stale(5)) sync(); });
  setInterval(() => { if (stale(30)) sync(); }, 5 * 60000);
  const start = () => { if (folderId() || (window.ApexCloud && ApexCloud.enabled)) setTimeout(() => { if (stale(30)) sync(); }, 4000); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

  window.ApexPyqDrive = { sync, papers, status, setFolder, setOverride, loadShared, onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
                          setKeep: fn => { keepFn = typeof fn === "function" ? fn : () => false; }, _parse: parse, _idFrom: idFrom, stale };
})();
