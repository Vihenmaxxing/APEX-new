/* ==========================================
   APEX 5.6 — PYQ LIBRARY

   The catalogue (exam, subject, year, session, type, title) is the public,
   read-only table pyq_papers in Supabase. The PDFs are files in Google Drive
   shared as "Anyone with the link can view", downloaded through the Google
   Drive API with a key restricted to that API (see docs/CLOUD-SETUP.md).

   Offline: the last catalogue is kept on the device (apexPyqCatalog), and
   downloaded papers are stored in their own IndexedDB database (APEXFILES),
   separate from player data. Nothing here is personal or synced.
   ========================================== */
(() => {
  const CFG = window.APEX_CLOUD_CONFIG || {};
  const CAT_KEY = "apexPyqCatalog";
  const FILES_DB = "APEXFILES", STORE = "pyq";
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const read = (k, f) => (window.ApexStore ? ApexStore.read(k, f) : f);
  const write = (k, v) => (window.ApexStore ? ApexStore.write(k, v) : false);

  let filters = { exam: "", subject: "", year: "", topic: "", q: "", downloaded: false };
  let downloaded = new Map();   // paperId -> { size, savedAt }
  let busy = new Set(), message = "", tone = "";

  /* ---------- device storage for downloaded papers ---------- */
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("This device cannot store files for offline use."));
      const rq = indexedDB.open(FILES_DB, 1);
      rq.onupgradeneeded = e => { const d = e.target.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: "paperId" }); };
      rq.onsuccess = e => resolve(e.target.result);
      rq.onerror = () => reject(rq.error);
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode), s = t.objectStore(STORE); let out;
      const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => resolve(out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error("aborted"));
    }));
  }
  async function loadDownloaded() {
    try {
      const all = await tx("readonly", s => s.getAll());
      downloaded = new Map((all || []).map(r => [r.paperId, { size: r.size, savedAt: r.savedAt }]));
    } catch (e) { downloaded = new Map(); }
  }

  /* ---------- catalogue ---------- */
  const serverCatalog = () => { const c = read(CAT_KEY, null); return c && Array.isArray(c.papers) ? c : { at: null, papers: [] }; };
  /* 5.7: the library is the papers added with the admin script (if any) plus
     everything in the shared Drive folder (pyq-drive.js). A file in both is
     listed once. Papers removed from Drive are kept apart (see removedPapers). */
  const drive = () => (window.ApexPyqDrive ? ApexPyqDrive.papers() : []);
  const sortPapers = list => list.sort((a, z) => String(a.exam).localeCompare(String(z.exam)) || (Number(z.year) || 0) - (Number(a.year) || 0) ||
    String(a.subject || "").localeCompare(String(z.subject || "")) || String(a.topic || "").localeCompare(String(z.topic || "")) || String(a.title).localeCompare(String(z.title)));
  function catalog() {
    const s = serverCatalog(), d = drive();
    const ids = new Set(s.papers.map(p => p.drive_file_id));
    const papers = s.papers.concat(d.filter(p => !ids.has(p.drive_file_id) && !p.removed && !p.hidden));
    const st = window.ApexPyqDrive ? ApexPyqDrive.status() : {};
    return { at: [s.at, st.at].filter(Boolean).sort().pop() || null, papers: sortPapers(papers) };
  }
  const removedPapers = () => drive().filter(p => p.removed && !p.hidden);
  const cloudReady = () => !!(window.ApexCloud && ApexCloud.enabled);
  async function refreshCatalog(force) {
    if (!cloudReady()) return { ok: false, message: "The PYQ library needs the APEX cloud, which is not set up in this copy." };
    const c = serverCatalog();
    if (!force && c.at && Date.now() - Date.parse(c.at) < 10 * 60 * 1000) return { ok: true };
    if (navigator.onLine === false) return { ok: false, message: "Offline. Showing the library from your last visit." };
    try {
      const papers = await ApexCloud._internal.http("GET",
        "/rest/v1/pyq_papers?select=id,exam,subject,year,session,paper_type,title,language,drive_file_id,size_bytes,pages&order=exam.asc,year.desc,subject.asc,title.asc",
        undefined, { auth: false });
      write(CAT_KEY, { at: new Date().toISOString(), papers: Array.isArray(papers) ? papers : [] });
      return { ok: true };
    } catch (e) { return { ok: false, message: "Could not update the library: " + (e.message || e) + " Showing your last copy." }; }
  }

  /* ---------- download, open, remove ---------- */
  function downloadUrl(p) {
    if (!CFG.pyqDriveApiKey) return null;
    return String(CFG.pyqDownloadUrl || "").replace("{id}", encodeURIComponent(p.drive_file_id)).replace("{key}", encodeURIComponent(CFG.pyqDriveApiKey));
  }
  async function download(p) {
    const url = downloadUrl(p);
    if (!url) return { ok: false, message: "Downloads are not set up in this copy of APEX (no Drive API key)." };
    if (navigator.onLine === false) return { ok: false, message: "You are offline. Connect to download papers." };
    let res;
    try { res = await fetch(url); } catch (e) { return { ok: false, message: "Could not reach Google Drive. Check your connection." }; }
    if (!res.ok) return { ok: false, message: res.status === 404 || res.status === 403 ? "This paper is not available right now (Drive refused it)." : `Download failed (${res.status}).` };
    const blob = await res.blob();
    const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...head) !== "%PDF-") return { ok: false, message: "The file that arrived is not a PDF, so it was not saved." };
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      await tx("readwrite", s => s.put({ paperId: p.id, title: p.title, blob: new Blob([blob], { type: "application/pdf" }), size: blob.size, savedAt: new Date().toISOString() }));
    } catch (e) { return { ok: false, message: "Not enough space to save this paper on the device." }; }
    downloaded.set(p.id, { size: blob.size, savedAt: new Date().toISOString() });
    return { ok: true, message: `Saved “${p.title}” for offline use.` };
  }
  async function removeDownload(p) {
    await tx("readwrite", s => s.delete(p.id));
    downloaded.delete(p.id);
  }
  async function openPaper(p) {
    const rec = await tx("readonly", s => s.get(p.id));
    if (!rec || !rec.blob) { say("That paper is no longer on this device. Download it again.", "bad"); return; }
    /* Android's web view cannot show a PDF: open it in the phone's PDF viewer. */
    if (window.ApexNative && ApexNative.available) {
      const name = (p.title || "paper").replace(/[\\/:*?"<>|]+/g, "-") + ".pdf";
      try { await ApexNative.openBlob(rec.blob, name, "application/pdf"); } catch (e) { say(String(e && e.message || e), "bad"); }
      return;
    }
    /* 5.8: APEX's own reader (pdfviewer58.js): single and two-page modes,
       zoom, full screen and the book page turn. It falls back to the
       browser's viewer by itself if it cannot run here. */
    const saveName = (p.title || "paper").replace(/[\\/:*?"<>|]+/g, "-") + ".pdf";
    const blob = rec.blob instanceof Blob ? rec.blob : new Blob([rec.blob], { type: "application/pdf" });
    if (window.ApexPdfViewer) { try { await ApexPdfViewer.open(blob, { title: p.title, saveName }); return; } catch (e) { console.warn("APEX: reader failed", e); } }
    const url = URL.createObjectURL(blob);
    const dlg = h("dialog", "pyq-viewer");
    const bar = h("div", "pyq-viewer-bar");
    const save = h("a", "secondary pyq-save", "Save a copy"); save.href = url; save.download = saveName;
    bar.append(h("strong", "", p.title), save, b("Close", "", () => dlg.close()));
    const frame = h("iframe"); frame.src = url; frame.title = p.title;
    dlg.append(bar, frame);
    dlg.addEventListener("close", () => { URL.revokeObjectURL(url); dlg.remove(); });
    document.body.appendChild(dlg);
    dlg.showModal();
  }

  /* ---------- page ---------- */
  function say(text, t) { message = text || ""; tone = t || ""; const m = $("pyqMsg"); if (m) { m.textContent = message; m.dataset.tone = tone; } }
  const mb = n => n ? (n / 1048576).toFixed(n < 1048576 ? 2 : 1) + " Mb" : "";
  function options(select, values, current, all) {
    select.replaceChildren(new Option(all, ""));
    values.forEach(v => select.appendChild(new Option(String(v), String(v))));
    select.value = values.map(String).includes(current) ? current : "";
  }
  function visible(papers) {
    const q = filters.q.trim().toLowerCase();
    return papers.filter(p =>
      (!filters.exam || p.exam === filters.exam) && (!filters.subject || (p.subject || "") === filters.subject) &&
      (!filters.year || String(p.year) === filters.year) && (!filters.topic || (p.topic || "") === filters.topic) && (!filters.downloaded || downloaded.has(p.id)) &&
      (!q || [p.title, p.exam, p.subject, p.topic, p.session, p.paper_type, String(p.year || "")].join(" ").toLowerCase().includes(q)));
  }
  function render() {
    const root = $("pyqRoot"); if (!root) return;
    const c = catalog(), papers = c.papers;
    root.replaceChildren();
    const bar = h("div", "card pyq-filters");
    const ex = h("select"), su = h("select"), yr = h("select"), tp = h("select"), q = h("input"), dl = h("label", "pyq-check"), dlBox = h("input");
    ex.setAttribute("aria-label", "Exam"); su.setAttribute("aria-label", "Subject"); yr.setAttribute("aria-label", "Year"); tp.setAttribute("aria-label", "Topic");
    const uniq = list => [...new Set(list.filter(Boolean))];
    options(ex, uniq(papers.map(p => p.exam)).sort(), filters.exam, "All exams");
    options(su, uniq(papers.filter(p => !filters.exam || p.exam === filters.exam).map(p => p.subject)).sort(), filters.subject, "All subjects");
    options(yr, uniq(papers.filter(p => !filters.exam || p.exam === filters.exam).map(p => p.year)).sort((a, z) => z - a), filters.year, "All years");
    const topics = uniq(papers.filter(p => (!filters.exam || p.exam === filters.exam) && (!filters.subject || p.subject === filters.subject)).map(p => p.topic)).sort();
    options(tp, topics, filters.topic, "All topics"); tp.hidden = !topics.length;
    tp.addEventListener("change", () => { filters.topic = tp.value; render(); });
    q.type = "search"; q.placeholder = "Search papers"; q.value = filters.q; q.setAttribute("aria-label", "Search papers");
    dlBox.type = "checkbox"; dlBox.checked = filters.downloaded; dl.append(dlBox, " Downloaded only");
    ex.addEventListener("change", () => { filters.exam = ex.value; filters.subject = ""; filters.year = ""; filters.topic = ""; render(); });
    su.addEventListener("change", () => { filters.subject = su.value; filters.topic = ""; render(); });
    yr.addEventListener("change", () => { filters.year = yr.value; render(); });
    q.addEventListener("input", () => { filters.q = q.value; drawList(); });
    dlBox.addEventListener("change", () => { filters.downloaded = dlBox.checked; drawList(); });
    bar.append(ex, su, yr, tp, q, dl);
    root.appendChild(drivePanel());
    root.appendChild(bar);

    const info = h("p", "muted-small pyq-info"); info.id = "pyqInfo";
    root.appendChild(info);
    const msg = h("p", "form-message pyq-msg", message); msg.id = "pyqMsg"; msg.dataset.tone = tone; msg.setAttribute("role", "status");
    root.appendChild(msg);
    const list = h("div", "pyq-list"); list.id = "pyqList";
    root.appendChild(list);
    drawList();
  }
  function drawInfo() {
    const info = $("pyqInfo"); if (!info) return;
    const c = catalog(), papers = c.papers;
    const st = window.ApexPyqDrive ? ApexPyqDrive.status() : {};
    info.textContent = !cloudReady() && !st.folder ? "The PYQ library needs the APEX cloud, which is not set up in this copy. Papers you downloaded earlier are still listed below."
      : c.at ? `${papers.length} paper${papers.length === 1 ? "" : "s"} · ${downloaded.size} on this device`
      : (st.running ? "Reading the PYQ folder…" : "Loading the library…");
  }
  function drawList() {
    const list = $("pyqList"); if (!list) return;
    drawInfo();
    list.replaceChildren();
    const papers = visible(catalog().papers);
    if (!papers.length) {
      list.appendChild(h("p", "empty-state", catalog().papers.length ? "No papers match these filters." : (navigator.onLine === false ? "You are offline and the library has not been loaded on this device yet." : "No papers in the library yet.")));
      return;
    }
    let group = null;
    papers.slice(0, 300).forEach(p => {
      const g = p.exam === "Topic-wise" && (p.subject || p.topic) ? `${p.exam} · ${[p.subject, p.topic].filter(Boolean).join(" · ")}` : p.year ? `${p.exam} · ${p.year}` : p.topic || p.subject ? `${p.exam} · ${[p.subject, p.topic].filter(Boolean).join(" · ")}` : `${p.exam} · year not set`;
      if (g !== group) { group = g; list.appendChild(h("h3", "pyq-group", g)); }
      const row = h("div", "pyq-row" + (downloaded.has(p.id) ? " is-saved" : ""));
      const copy = h("div", "pyq-copy");
      copy.append(h("strong", "", p.title), h("span", "", [p.subject, p.topic, p.session, p.paper_type, p.language, p.pages ? `${p.pages} pages` : "", mb(p.size_bytes)].filter(Boolean).join(" · ")));
      if (p.uncertain && p.uncertain.length) copy.appendChild(h("small", "pyq-flag", `Not read from the folder: ${p.uncertain.join(", ")}` + (isAdmin() ? "" : " (the admin can correct it)")));
      const dlRec = downloaded.get(p.id);
      if (dlRec && p.modifiedTime && dlRec.savedAt && Date.parse(p.modifiedTime) > Date.parse(dlRec.savedAt)) copy.appendChild(h("small", "pyq-flag", "A newer version is in Drive: remove this copy and download it again."));
      const acts = h("div", "pyq-actions");
      if (busy.has(p.id)) acts.appendChild(h("span", "pyq-busy", "Downloading…"));
      else if (downloaded.has(p.id)) {
        acts.append(b("Open", "", () => openPaper(p)), b("Remove", "secondary", async () => {
          if (!(await ApexDialog.confirm({ title: "Remove the downloaded copy?", confirmLabel: "Remove",
            message: "Only this device's copy is removed. You can download it again later.", record: { label: p.title } }))) return;
          await removeDownload(p); say(`Removed “${p.title}” from this device.`, "ok"); drawList();
        }));
      } else {
        const go = b("Download", "secondary", async () => {
          busy.add(p.id); drawList();
          const r = await download(p);
          busy.delete(p.id); say(r.message, r.ok ? "ok" : "bad"); drawList();
        });
        if (navigator.onLine === false || !downloadUrl(p)) go.disabled = true;
        acts.appendChild(go);
      }
      if (p.source === "drive" && isAdmin()) acts.appendChild(b("Correct details", "secondary", () => correct(p)));
      row.append(copy, acts); list.appendChild(row);
    });
    /* Papers gone from the Drive folder: listed apart, never silently dropped. */
    const gone = removedPapers();
    if (gone.length) {
      const det = h("details", "pyq-removed"); det.appendChild(h("summary", "", `Removed from the Drive folder (${gone.length})`));
      det.appendChild(h("p", "muted-small", "These files are no longer in the folder, so they cannot be downloaded. A copy already on this device still opens until you remove it."));
      gone.forEach(p => {
        const row = h("div", "pyq-row is-removed"), copy = h("div", "pyq-copy"), acts = h("div", "pyq-actions");
        copy.append(h("strong", "", p.title), h("span", "", [p.exam, p.year, p.subject, `removed ${new Date(p.removedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`].filter(Boolean).join(" · ")));
        if (downloaded.has(p.id)) acts.append(b("Open", "", () => openPaper(p)), b("Remove copy", "secondary", async () => { await removeDownload(p); drawList(); }));
        row.append(copy, acts); det.appendChild(row);
      });
      list.appendChild(det);
    }
  }
  const isAdmin = () => !!(window.ApexPyqDrive && ApexPyqDrive.status().admin);
  async function correct(p) {
    const v = await ApexDialog.form({ title: "Correct paper details", record: { label: p.name || p.title, lines: [p.path && p.path.length ? "Folder: " + p.path.join(" / ") : ""] },
      message: "Corrections apply for every player. Leave a box empty to use what APEX read from the folder.",
      fields: [{ name: "title", label: "Title", value: p.corrected ? p.title : "", placeholder: p.title, maxlength: 160 },
               { name: "exam", label: "Exam", value: "", placeholder: p.exam || "", maxlength: 60 },
               { name: "year", label: "Year", type: "number", value: "", placeholder: p.year ? String(p.year) : "", min: 1950, max: 2100, step: 1 },
               { name: "subject", label: "Subject", value: "", placeholder: p.subject || "", maxlength: 60 },
               { name: "topic", label: "Topic", value: "", placeholder: p.topic || "", maxlength: 80 },
               { name: "hidden", label: "Show to players", type: "select", value: "show", options: [{ value: "show", label: "Show" }, { value: "hide", label: "Hide this paper" }] }] });
    if (!v) return;
    const r = await ApexPyqDrive.setOverride(p.drive_file_id, { ...v, hidden: v.hidden === "hide" });
    ApexDialog.notify(r.ok ? "Paper details saved." : r.message, r.ok ? "ok" : "bad");
    render();
  }
  /* Sync status, Sync now, and (for the admin) the folder. */
  function drivePanel() {
    const card = h("div", "card pyq-sync"); card.id = "pyqSync";
    const D = window.ApexPyqDrive; if (!D) return card;
    const st = D.status();
    const when = x => (x ? new Date(x).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
    const line = h("p", "pyq-sync-line");
    if (!st.folder) line.textContent = st.admin ? "No PYQ folder yet. Paste the link to your Google Drive folder below." : "The PYQ folder has not been set up yet.";
    else if (st.running) line.textContent = "Reading the PYQ folder…";
    else {
      line.textContent = `Drive folder · last synced ${when(st.at)}`;
      if (st.result && st.at) line.textContent += ` · ${st.result.total} paper${st.result.total === 1 ? "" : "s"}` + (st.result.added || st.result.changed || st.result.removed ? ` (${[st.result.added && st.result.added + " new", st.result.changed && st.result.changed + " updated", st.result.removed && st.result.removed + " removed"].filter(Boolean).join(", ")})` : "") + (st.result.skipped ? ` · ${st.result.skipped} non-PDF file${st.result.skipped === 1 ? "" : "s"} skipped` : "");
    }
    const acts = h("div", "pyq-sync-actions");
    const now = b(st.running ? "Syncing…" : "Sync now", "secondary", async () => { now.disabled = true; now.textContent = "Syncing…"; const r = await D.sync({ keep: id => downloaded.has("drive:" + id) }); say(r.ok ? "Library up to date." : r.message, r.ok ? "ok" : "bad"); render(); });
    now.disabled = st.running || !st.folder || navigator.onLine === false; now.id = "pyqSyncNow";
    acts.appendChild(now);
    card.append(line, acts);
    if (st.lastError) { const e = h("p", "pyq-sync-error", `Last attempt ${when(st.lastAttempt)} failed: ${st.lastError}${st.at ? " The library below is from the last successful sync." : ""}`); e.setAttribute("role", "alert"); card.appendChild(e); }
    if (st.admin && st.folderSource !== "config") {
      const adm = h("details", "pyq-admin"); adm.appendChild(h("summary", "", "Admin: PYQ folder"));
      const inp = h("input"); inp.type = "url"; inp.placeholder = "https://drive.google.com/drive/folders/…"; inp.setAttribute("aria-label", "PYQ folder link"); inp.value = st.folder ? `https://drive.google.com/drive/folders/${st.folder}` : "";
      adm.append(h("p", "muted-small", "Share the folder as “Anyone with the link can view”, then paste its link. Every player's APEX reads this folder. Layout: JEE Main / 2024 / file.pdf, JEE Advanced / 2023 / file.pdf, Topic-wise / Physics / Rotation / file.pdf."),
        inp, b("Save folder", "", async () => { const r = await D.setFolder(inp.value); say(r.message, r.ok ? "ok" : "bad"); if (r.ok) { await D.sync({ keep: id => downloaded.has("drive:" + id) }); render(); } }));
      card.appendChild(adm);
    }
    return card;
  }
  async function open() {
    await loadDownloaded();
    if (window.ApexPyqDrive) ApexPyqDrive.setKeep(id => downloaded.has("drive:" + id));
    render();
    if (window.ApexPyqDrive && ApexPyqDrive.stale(5)) ApexPyqDrive.sync().then(() => { if ($("pyqRoot") && !$("pyqPage").hidden) render(); });
    const r = await refreshCatalog(false);
    /* Without the cloud the summary line already says so; don't repeat it. */
    if (!r.ok && r.message && cloudReady()) say(r.message, "bad");
    render();
  }
  window.addEventListener("online", () => { if ($("pyqRoot") && !$("pyqPage").hidden) open(); });
  window.addEventListener("offline", () => { if ($("pyqRoot")) drawList(); });

  if (window.ApexPyqDrive) ApexPyqDrive.onChange(() => { const pg = $("pyqPage"); if ($("pyqRoot") && pg && !pg.hidden) { const old = $("pyqSync"); if (old) old.replaceWith(drivePanel()); } });
  window.addEventListener("apex:pyq-synced", () => { const pg = $("pyqPage"); if ($("pyqRoot") && pg && !pg.hidden) render(); });
  window.ApexPYQ = { open, refreshCatalog, download, removeDownload, catalog, loadDownloaded, isDownloaded: id => downloaded.has(id) };
  window.renderPYQ = open;
})();
