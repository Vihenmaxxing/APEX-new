/* ==========================================
   APEX 5.6 — ACCOUNTS, CLOUD SYNC AND CLOUD BACKUPS

   Offline first. Every module keeps saving to this device exactly as before;
   this file only copies changes to and from the player's Supabase account
   when there is a connection. With no configuration, or signed out, APEX is
   unchanged.

   HOW SYNC WORKS
     * Each record (a task, a fitness session, a study record, a finance
       entry, a special day …) is synced on its own, so two devices that add
       different records offline both keep everything.
     * The server applies a change only if it is NEWER than the copy it holds
       (supabase/apex-schema.sql → sync_push). Older changes are refused and
       the newer server copy is sent back, so newer data is never overwritten
       by older data.
     * Deletions travel as tombstones, so they reach devices that were off.
     * Changes are detected by comparing every record with a fingerprint of
       its last synced version (the "shadow"). The shadow lives in
       apexSyncState on this device only.
     * Device clocks are corrected to the server's clock.

   ONE DEVICE, ONE PLAYER
     This device's APEX data is linked to the first account that syncs it.
     Another player cannot sign in on top of it and receive it; switching
     player is an explicit step that is refused while the current player has
     unsynced changes, and takes a local snapshot first.

   Storage (device-only, never in backups):
     apexCloudSession  tokens        apexSyncState   shadow, cursor, owner
     apexCloudProfile  cached username / Player ID for offline display
   ========================================== */
(() => {
  const CFG = Object.assign({ supabaseUrl: "", supabaseAnonKey: "" }, window.APEX_CLOUD_CONFIG || {});
  const BASE = String(CFG.supabaseUrl || "").replace(/\/+$/, "");
  const CONFIGURED = /^https:\/\/[^/]+$/.test(BASE) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE);
  const KEY = CONFIGURED && typeof CFG.supabaseAnonKey === "string" && CFG.supabaseAnonKey.length > 20 ? CFG.supabaseAnonKey : "";
  const ENABLED = !!(CONFIGURED && KEY);
  const KEY_IS_JWT = /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(KEY);
  const K = { session: "apexCloudSession", state: "apexSyncState", profile: "apexCloudProfile" };
  const APP_VERSION = typeof APEX_APP_VERSION !== "undefined" ? APEX_APP_VERSION : "5.6";

  const read = (k, f) => (window.ApexStore ? ApexStore.read(k, f) : f);
  const write = (k, v) => (window.ApexStore ? ApexStore.write(k, v) : false);
  const remove = k => { if (window.ApexStore) ApexStore.remove(k); };

  /* ---------- small helpers ---------- */
  function stable(v) {
    if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
    return "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
  }
  function fnv(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }
  const hashOf = v => fnv(stable(v));
  const rid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  class CloudError extends Error {
    constructor(message, status, code) { super(message); this.status = status || 0; this.code = code || ""; }
  }

  /* ============================================================
     1. SESSION AND HTTP
     ============================================================ */
  let session = read(K.session, null);
  if (!session || typeof session !== "object" || !session.access_token) session = null;
  let refreshing = null;

  function saveSession(s) {
    session = s ? {
      access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (Number(s.expires_in) || 3600),
      user: s.user ? { id: s.user.id, email: s.user.email } : (session && session.user) || null
    } : null;
    if (session) write(K.session, session); else remove(K.session);
    emit();
  }

  async function http(method, path, body, opts = {}) {
    if (!ENABLED) throw new CloudError("Cloud is not set up.", 0, "not_configured");
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw new CloudError("You are offline.", 0, "offline");
    if (opts.auth !== false && session) await ensureFresh();
    const headers = { apikey: KEY, "Content-Type": "application/json" };
    /* 5.7: a signed-in request carries the player's token. An anonymous one
       carries the key as a bearer token only if the key is a JWT (the older
       "anon" keys). Newer projects use publishable keys (sb_publishable_…),
       which are not JWTs: those go in the apikey header alone, and the
       Supabase gateway assigns the anonymous role itself. */
    if (opts.auth !== false && session) headers.Authorization = "Bearer " + session.access_token;
    else if (KEY_IS_JWT) headers.Authorization = "Bearer " + KEY;
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), opts.timeout || 25000) : null;
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
    } catch (e) {
      throw new CloudError(e && e.name === "AbortError" ? "The server took too long to answer." : "Could not reach the server.", 0, "network");
    } finally { if (timer) clearTimeout(timer); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (res.status === 401 && opts.auth !== false && session && !opts.retried) {
      /* An expired token: refresh once and retry. */
      const ok = await refreshSession().then(() => true, () => false);
      if (ok) return http(method, path, body, { ...opts, retried: true });
    }
    if (!res.ok) {
      const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `Request failed (${res.status})`;
      throw new CloudError(String(msg), res.status, (data && (data.error_code || data.code)) || "");
    }
    return data;
  }
  const rpc = (name, args, opts) => http("POST", `/rest/v1/rpc/${name}`, args || {}, opts);

  function ensureFresh() {
    if (!session) return Promise.resolve();
    if (session.expires_at - 60 > Date.now() / 1000) return Promise.resolve();
    return refreshSession();
  }
  function refreshSession() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try {
        const s = await http("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token }, { auth: false });
        saveSession(s);
      } catch (e) {
        if (e.status === 400 || e.status === 401 || e.status === 403) {
          /* Revoked or expired for good. Local data is kept; only the session goes. */
          saveSession(null);
          setStatus("signedout", "Your session ended. Sign in again to keep syncing. Everything on this device is kept.");
        }
        throw e;
      } finally { refreshing = null; }
    })();
    return refreshing;
  }

  /* ============================================================
     2. ACCOUNT
     ============================================================ */
  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  const friendly = e => {
    if (!e) return "Something went wrong.";
    if (e.code === "offline") return "You are offline. Connect to the internet and try again.";
    if (e.code === "network") return "Could not reach the APEX server. Check your connection and try again.";
    if (e.code === "not_configured") return "Cloud features are not set up in this copy of APEX.";
    return e.message;
  };

  async function checkUsername(username) {
    if (!USERNAME_RE.test(username || "")) return { available: false, message: "Usernames are 3–20 characters: letters, numbers and _ only." };
    return rpc("username_available", { p_username: username }, { auth: false });
  }

  async function signUp({ username, email, password }) {
    username = String(username || "").trim(); email = String(email || "").trim();
    if (!USERNAME_RE.test(username)) return { ok: false, message: "Usernames are 3–20 characters: letters, numbers and _ only." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Enter a valid email. It is only used to reset your password." };
    if (String(password || "").length < 8) return { ok: false, message: "Use a password of at least 8 characters." };
    try {
      const av = await checkUsername(username);
      if (!av.available) return { ok: false, message: av.message || "That username is taken." };
      const res = await http("POST", "/auth/v1/signup", { email, password, data: { username } }, { auth: false });
      if (res && res.access_token) { saveSession(res); await loadProfile(); autoLink(); return { ok: true, signedIn: true }; }
      return { ok: true, signedIn: false, message: "Account created. Open the email we sent to confirm it, then sign in." };
    } catch (e) {
      if (e.status >= 500 || /database error/i.test(e.message)) return { ok: false, message: "That username was taken a moment ago, or the email is already registered. Try another." };
      if (/already registered|already been registered/i.test(e.message)) return { ok: false, message: "That email already has an APEX account. Sign in instead." };
      if (/password/i.test(e.message)) return { ok: false, message: e.message };
      return { ok: false, message: friendly(e) };
    }
  }

  async function signIn(identifier, password) {
    identifier = String(identifier || "").trim();
    if (!identifier || !password) return { ok: false, message: "Enter your username and password." };
    try {
      let email = identifier;
      if (!identifier.includes("@")) {
        const r = await rpc("login_email_for_username", { p_username: identifier, p_password: password }, { auth: false });
        if (r.error === "locked") return { ok: false, message: `Too many wrong passwords. Try again in ${Math.ceil((r.retry_after_seconds || 900) / 60)} minutes.` };
        if (!r.ok) return { ok: false, message: "Wrong username or password." };
        email = r.email;
      }
      const s = await http("POST", "/auth/v1/token?grant_type=password", { email, password }, { auth: false });
      saveSession(s);
      await loadProfile();
      autoLink();
      return { ok: true };
    } catch (e) {
      if (e.status === 400 && /confirm/i.test(e.message)) return { ok: false, message: "Confirm your email first: open the link we sent when you signed up." };
      if (e.status === 400) return { ok: false, message: "Wrong username or password." };
      return { ok: false, message: friendly(e) };
    }
  }

  async function signOut() {
    /* scope=local ends only THIS device's session. Supabase's default is
       "global", which would sign the player out on every device. */
    try { if (session) await http("POST", "/auth/v1/logout?scope=local", {}, { timeout: 8000 }); } catch (e) { /* signing out locally is what matters */ }
    saveSession(null); remove(K.profile); view = "signin";
    setStatus("signedout", "Signed out. Everything stays on this device.");
  }

  /* Reset: a 6-digit code is emailed (see CLOUD-SETUP.md for the template). */
  async function sendResetCode(email) {
    email = String(email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Enter the email on your account." };
    try { await http("POST", "/auth/v1/recover", { email }, { auth: false }); }
    catch (e) { if (e.code === "offline" || e.code === "network") return { ok: false, message: friendly(e) }; }
    /* The same answer whether or not the email has an account. */
    return { ok: true, message: "If an APEX account uses that email, a 6-digit code is on its way. It can take a minute." };
  }
  async function resetWithCode(email, code, newPassword) {
    if (!/^\d{6}$/.test(String(code || "").trim())) return { ok: false, message: "Enter the 6-digit code from the email." };
    if (String(newPassword || "").length < 8) return { ok: false, message: "Use a new password of at least 8 characters." };
    try {
      const s = await http("POST", "/auth/v1/verify", { type: "recovery", email: String(email).trim(), token: String(code).trim() }, { auth: false });
      saveSession(s);
      await http("PUT", "/auth/v1/user", { password: newPassword });
      await loadProfile();
      return { ok: true, message: "Password changed. You are signed in." };
    } catch (e) {
      if (e.status === 403 || e.status === 400 || e.status === 401) return { ok: false, message: "That code is wrong or has expired. Request a new one." };
      return { ok: false, message: friendly(e) };
    }
  }
  async function changePassword(newPassword) {
    if (String(newPassword || "").length < 8) return { ok: false, message: "Use a password of at least 8 characters." };
    try { await http("PUT", "/auth/v1/user", { password: newPassword }); return { ok: true, message: "Password changed." }; }
    catch (e) { return { ok: false, message: /same/i.test(e.message) ? "That is already your password." : friendly(e) }; }
  }
  async function changeUsername(username) {
    try {
      const r = await rpc("change_username", { p_username: String(username || "").trim() });
      if (r.ok) { await loadProfile(); return { ok: true, message: `Username changed to ${r.username}.` }; }
      return { ok: false, message: r.message };
    } catch (e) { return { ok: false, message: friendly(e) }; }
  }
  async function loadProfile() {
    try { const p = await rpc("my_profile"); write(K.profile, p); emit(); return p; }
    catch (e) { return read(K.profile, null); }
  }
  const profile = () => read(K.profile, null);
  const userId = () => (session && session.user && session.user.id) || null;

  /* ============================================================
     3. WHAT IS SYNCED
     ============================================================ */
  const ARRAYS = [
    { c: "tasks",       key: "apexTasks" },
    { c: "habits",      key: "apexHabits" },
    { c: "habitLogs",   key: "apexHabitLogs", id: r => (r && r.habitId && r.date ? `${r.habitId}|${r.date}` : null) },
    { c: "fitness",     key: "apexFitnessRecords" },
    { c: "xpLedger",    key: "apexXPLedger" },
    { c: "testScores",  key: "apexTestScores" },
    { c: "financeTx",   key: "apexFinanceTx" },
    { c: "specialDays", key: "apexSpecialDays" },
    { c: "quotes",      key: "apexQuoteLibrary" },
    /* 5.7 */
    { c: "targets",      key: "apexDailyTargets" },
    { c: "targetLog",    key: "apexTargetLog" },
    { c: "monthTargets", key: "apexMonthlyTargets" },
    /* 5.8: custom monthly targets and long-term goals */
    { c: "mtargets",     key: "apexCustomTargets" },
    { c: "goals",        key: "apexGoals" }
  ];
  /* Single values: settings, preferences and progress. */
  const DOCS = ["apexFinanceSettings", "apexQuotePrefs", "apexQuoteDefaultEdits", "apexNotifyPrefs",
                "apexSessions", "apexXPState", "apexEvents", "apexWatch",
                /* 5.7: test goals, clock and wallpaper settings (the wallpaper photo itself stays on the device) */
                "apexTestGoals", "apexClock", "apexWallpaper",
                /* 5.8: equipped cosmetics, and the one-time 5.7 targets copy marker */
                "apexCosmetics", "apexTargetsMeta"];
  const SYNCED_KEYS = new Set(ARRAYS.map(a => a.key).concat(DOCS));

  /* Records written before ids existed get a stable id from their content. */
  const recId = (def, r) => {
    if (def.id) return def.id(r);
    if (r && (typeof r.id === "string" || typeof r.id === "number") && String(r.id)) return String(r.id);
    return r && typeof r === "object" ? "h:" + hashOf(r) : null;
  };

  function studyAvailable() {
    try { return typeof studyStorageMode !== "undefined" && studyStorageMode === "indexeddb" && Array.isArray(studyRecords); }
    catch (e) { return false; }
  }
  /* Study records live in IndexedDB with device-local numeric ids, so each
     one is given a global `uid` for syncing. */
  async function ensureStudyUids() {
    if (!studyAvailable()) return;
    for (const r of studyRecords) {
      if (r.uid) continue;
      r.uid = rid("s-");
      try { await databaseRequest("readwrite", "put", r); } catch (e) { delete r.uid; }
    }
  }
  const studyData = r => { const c = { ...r }; delete c.id; return c; };

  /* Everything that would be synced right now: collection → id → data. */
  function snapshotLocal() {
    const out = {};
    ARRAYS.forEach(def => {
      const list = read(def.key, []);
      const m = {};
      (Array.isArray(list) ? list : []).forEach(r => { const id = recId(def, r); if (id) m[id] = r; });
      out[def.c] = m;
    });
    const docs = {};
    DOCS.forEach(k => { const v = read(k, undefined); if (v !== undefined && v !== null) docs[k] = v; });
    out.doc = docs;
    if (studyAvailable()) {
      const m = {};
      studyRecords.forEach(r => { if (r.uid) m[r.uid] = studyData(r); });
      out.study = m;
    }
    return out;
  }
  function hasLocalData() {
    const snap = snapshotLocal();
    return ["tasks", "habits", "fitness", "testScores", "financeTx", "specialDays", "quotes", "study"]
      .some(c => snap[c] && Object.keys(snap[c]).length);
  }

  /* ============================================================
     4. APPLYING REMOTE CHANGES, AND TELLING MODULES ABOUT THEM
     ============================================================ */
  let applying = false;
  async function applyRows(rows, before) {
    const touched = new Set();
    const byArray = {};
    for (const row of rows) {
      const local = before[row.c] ? before[row.c][row.id] : undefined;
      const remoteHash = row.del ? null : hashOf(row.d);
      const localHash = local === undefined ? null : hashOf(local);
      if (remoteHash === localHash) { setShadow(row.c, row.id, remoteHash); clearStamp(row.c, row.id); continue; }
      clearStamp(row.c, row.id);
      if (row.c === "doc") {
        if (!DOCS.includes(row.id)) continue;
        applying = true;
        try {
          if (row.del) remove(row.id);
          else if (row.id === "apexXPState") write(row.id, mergeXP(read(row.id, null), row.d));
          else write(row.id, row.d);
        } finally { applying = false; }
        touched.add("doc:" + row.id);
      } else if (row.c === "study") {
        if (!studyAvailable()) continue;
        await applyStudy(row);
        touched.add("study");
      } else {
        (byArray[row.c] = byArray[row.c] || []).push(row);
      }
      /* For XP the shadow is the SERVER's version, so the merged result
         differs from it and is pushed back up; every device converges. */
      setShadow(row.c, row.id, remoteHash);
      if (row.c === "doc" && row.id === "apexXPState" && hashOf(read("apexXPState", null)) !== remoteHash) again = true;
    }
    for (const [c, list] of Object.entries(byArray)) {
      const def = ARRAYS.find(a => a.c === c); if (!def) continue;
      const arr = read(def.key, []);
      const items = Array.isArray(arr) ? arr.slice() : [];
      list.forEach(row => {
        const i = items.findIndex(r => recId(def, r) === row.id);
        if (row.del) { if (i >= 0) items.splice(i, 1); }
        else if (i >= 0) items[i] = row.d;
        else items.push(row.d);
      });
      applying = true;
      try { write(def.key, items); } finally { applying = false; }
      touched.add(c);
    }
    refreshModules(touched);
    return touched;
  }
  async function applyStudy(row) {
    const i = studyRecords.findIndex(r => r.uid === row.id);
    if (row.del) {
      if (i < 0) return;
      await databaseRequest("readwrite", "delete", studyRecords[i].id);
      studyRecords.splice(i, 1);
    } else if (i >= 0) {
      const next = { ...row.d, uid: row.id, id: studyRecords[i].id };
      await databaseRequest("readwrite", "put", next);
      studyRecords[i] = next;
    } else {
      const copy = { ...row.d, uid: row.id }; delete copy.id;
      const id = await databaseRequest("readwrite", "add", copy);
      studyRecords.push({ ...copy, id });
    }
  }
  /* XP FROM SEVERAL DEVICES
     Each device's earnings are counted separately in `devices`
     ({ deviceId: XP earned there }). Merging keeps the highest count seen for
     each device and the total is their sum, so XP earned on two devices
     offline — or on two devices used separately before 5.6 — is all kept,
     and none is counted twice. `awarded` keys are unioned, so no award can
     repeat. (Part 3 moves XP to the server; this keeps it correct until then.) */
  function normalizeXP(doc, deviceId) {
    if (!doc || typeof doc !== "object") return doc;
    const devices = doc.devices && typeof doc.devices === "object" ? { ...doc.devices } : {};
    const total = Math.max(0, Math.round(Number(doc.totalXP) || 0));
    const counted = Object.values(devices).reduce((s, v) => s + (Number(v) || 0), 0);
    if (total !== counted) devices[deviceId] = (Number(devices[deviceId]) || 0) + (total - counted);
    return { ...doc, devices };
  }
  function mergeXP(local, remote) {
    if (!local || typeof local !== "object") return remote;
    if (!remote || typeof remote !== "object") return local;
    /* A reset on any device starts a new count everywhere: the side with the
       later reset wins outright, so the old totals cannot come back. */
    const lr = String(local.resetAt || ""), rr = String(remote.resetAt || "");
    if (lr !== rr) return lr > rr ? normalizeXP(local, state.deviceId) : normalizeXP(remote, "remote-legacy");
    const l = normalizeXP(local, state.deviceId), r = normalizeXP(remote, "remote-legacy");
    const devices = { ...r.devices };
    Object.entries(l.devices).forEach(([d, v]) => { devices[d] = Math.max(Number(devices[d]) || 0, Number(v) || 0); });
    const totalXP = Math.max(0, Object.values(devices).reduce((s, v) => s + (Number(v) || 0), 0));
    return { ...r, ...l, devices, totalXP, awarded: { ...(r.awarded || {}), ...(l.awarded || {}) }, seeded: !!(l.seeded || r.seeded) };
  }
  /* Before each sync, XP earned on this device since the last one is
     credited to this device's counter. */
  function prepareXP() {
    const cur = read("apexXPState", null);
    if (!cur || typeof cur !== "object") return;
    const next = normalizeXP(cur, state.deviceId);
    if (stable(next) === stable(cur)) return;
    applying = true;
    try { write("apexXPState", next); } finally { applying = false; }
    try { xpState = xpLoadState(); xpState.devices = next.devices; } catch (e) {}
  }

  /* Modules that hold their data in memory are reloaded from storage, so
     their next save cannot overwrite what was just downloaded. */
  function refreshModules(touched) {
    const safe = (name, fn) => { try { fn(); } catch (e) { console.warn(`APEX sync: refreshing ${name} failed`, e); } };
    const has = t => touched.has(t);
    /* 5.8: tasks still sync (kept for history), but nothing shows them. */
    if (has("habits") || has("habitLogs")) safe("habits", () => {
      habits = read("apexHabits", []); habitLogs = read("apexHabitLogs", []);
      if (typeof renderHabits === "function") renderHabits();
    });
    if (has("fitness")) safe("fitness", () => {
      const raw = read("apexFitnessRecords", []); fit = (Array.isArray(raw) ? raw : []).filter(r => r && r.date);
      if (typeof renderFitness === "function") renderFitness();
    });
    if (has("xpLedger") || has("doc:apexXPState")) safe("xp", () => {
      xpState = xpLoadState(); xpLedger = xpLoadLedger();
      if (typeof xpRenderAll === "function") xpRenderAll();
    });
    if (has("doc:apexNotifyPrefs")) safe("alerts", () => { notifyPrefs = read("apexNotifyPrefs", { sound: true }); });
    if (has("study")) safe("study", () => { if (typeof renderAnalytics === "function") renderAnalytics(); });
    if (has("financeTx") || has("doc:apexFinanceSettings")) safe("finance", () => { if (typeof renderFinance === "function") renderFinance(); });
    if (has("testScores")) safe("tests", () => { if (typeof renderTests === "function") renderTests(); });
    if (has("specialDays")) safe("special days", () => { if (typeof renderSpecialDays === "function") renderSpecialDays(); });
    if (has("quotes") || has("doc:apexQuotePrefs") || has("doc:apexQuoteDefaultEdits"))
      safe("quotes", () => { if (typeof showDailyQuote === "function") showDailyQuote(); });
    try { window.dispatchEvent(new CustomEvent("apex:synced", { detail: { touched: [...touched] } })); } catch (e) {}
  }

  /* ============================================================
     5. SYNC STATE AND THE SYNC CYCLE
     ============================================================ */
  function loadState() {
    const s = read(K.state, null);
    const st = s && typeof s === "object" ? s : {};
    return { deviceId: st.deviceId || rid("d-"), owner: st.owner || null, ownerName: st.ownerName || "",
             cursor: Number(st.cursor) || 0, shadow: st.shadow && typeof st.shadow === "object" ? st.shadow : {},
             offsetMs: Number(st.offsetMs) || 0, lastSync: st.lastSync || null, lastError: st.lastError || "",
             rejected: Array.isArray(st.rejected) ? st.rejected.slice(-50) : [], conflicts: Number(st.conflicts) || 0,
             lastAutoBackupTry: st.lastAutoBackupTry || 0, lastBackup: st.lastBackup || null,
             stamps: st.stamps && typeof st.stamps === "object" ? st.stamps : {} };
  }
  let state = loadState();
  const saveState = () => write(K.state, state);
  if (!read(K.state, null)) saveState();
  const setShadow = (c, id, h) => {
    const m = state.shadow[c] = state.shadow[c] || {};
    if (h === null || h === undefined) delete m[id]; else m[id] = h;
  };
  const serverNow = () => new Date(Date.now() + state.offsetMs);

  /* Local changes since the last sync, as server changes. */
  function diff(snap) {
    const changes = [];
    const firstTime = !state.lastSync;
    Object.entries(snap).forEach(([c, recs]) => {
      const shadow = state.shadow[c] || {};
      Object.entries(recs).forEach(([id, data]) => {
        const h = hashOf(data);
        if (shadow[id] === h) return;
        /* A device's settings and XP are never pushed on its first sync: the
           account's copy is downloaded (and XP merged) first, then anything
           the account did not have goes up on the next cycle. Otherwise a
           newly linked device could replace the account's settings or XP. */
        if (firstTime && c === "doc") return;
        /* On a device's first sync, its existing records carry their own age,
           so a newer copy already in the cloud is not overwritten by them. */
        const own = data && typeof data === "object" ? (data.updatedAt || data.createdAt) : null;
        const st = state.stamps[c + "\u0000" + id];
        const m = firstTime ? (own && !isNaN(Date.parse(own)) ? new Date(Math.min(Date.parse(own), serverNow().getTime())) : new Date("2000-01-01t00:00:00z"))
                : st && st.h === h ? new Date(st.m) : serverNow();
        changes.push({ c, id, d: data, m: m.toISOString(), h });
      });
      Object.keys(shadow).forEach(id => {
        if (id in recs) return;
        const st = state.stamps[c + "\u0000" + id];
        changes.push({ c, id, del: true, m: (st && st.h === null ? new Date(st.m) : serverNow()).toISOString(), h: null });
      });
    });
    return changes;
  }
  /* A change the server refused is not offered again unchanged, but it is
     retried after 6 hours: 5.7 adds collections that a server not yet
     upgraded refuses, and they must go up once the SQL has been run. */
  const REJECT_RETRY_MS = 6 * 3600 * 1000;
  const isRejected = ch => state.rejected.some(r => r.c === ch.c && r.id === ch.id && r.h === ch.h && Date.now() - Date.parse(r.at || 0) < REJECT_RETRY_MS);
  function pendingCount() {
    if (!state.owner) return 0;
    try { return diff(snapshotLocal()).filter(ch => !isRejected(ch)).length; }
    catch (e) { return 0; }
  }

  /* Record WHEN each local change happened, as it happens — online or not.
     A change made offline keeps the time it was made, so on reconnecting it
     cannot beat a newer change from another device. */
  function markChanges() {
    if (!state.owner || !state.lastSync || state.owner !== userId()) return;
    let changed = false;
    try {
      diff(snapshotLocal()).forEach(ch => {
        const k = ch.c + "\u0000" + ch.id, cur = state.stamps[k];
        if (!cur || cur.h !== ch.h) { state.stamps[k] = { h: ch.h, m: serverNow().toISOString() }; changed = true; }
      });
    } catch (e) { return; }
    if (changed) saveState();
  }
  const clearStamp = (c, id) => { delete state.stamps[c + "\u0000" + id]; };

  /* ---------- status ---------- */
  const status = { state: ENABLED ? (session ? "idle" : "signedout") : "off", message: "", busy: false };
  const listeners = new Set();
  function emit() { listeners.forEach(fn => { try { fn(getStatus()); } catch (e) {} }); renderHeader(); }
  function setStatus(s, message) { status.state = s; status.message = message || ""; emit(); }
  function getStatus() {
    return { ...status, enabled: ENABLED, signedIn: !!session, lastSync: state.lastSync, lastError: state.lastError,
             owner: state.owner, linked: !!(session && state.owner === userId()), conflicts: state.conflicts,
             rejected: state.rejected.length, lastBackup: state.lastBackup, online: navigator.onLine !== false };
  }

  /* ---------- linking this device to the signed-in player ---------- */
  function linkState() {
    if (!session) return "signedout";
    if (!state.owner) return hasLocalData() ? "ask" : "free";
    return state.owner === userId() ? "linked" : "other";
  }
  /* 5.7: a device with no APEX data is linked as soon as its player signs
     in, and synced straight away. In 5.6 it was linked only when Settings
     was drawn, and its first sync waited for the next change or the 3-minute
     timer, so a fresh device showed no data and no rewards for a while. */
  function autoLink() {
    if (!session || linkState() !== "free") return false;
    linkDevice(); syncNow("linked");
    return true;
  }
  function linkDevice() {
    const p = profile();
    state.owner = userId(); state.ownerName = (p && p.username) || "";
    state.cursor = 0; state.shadow = {}; state.lastSync = null; state.conflicts = 0; state.rejected = []; state.stamps = {};
    saveState(); emit();
  }
  /* Replace this device's data with another player's. Refused if the
     current owner has changes that never reached the cloud. */
  async function switchPlayer() {
    if (!session) return { ok: false, message: "Sign in first." };
    const pending = pendingCount();
    if (state.owner && pending > 0)
      return { ok: false, message: `${state.ownerName || "The previous player"} has ${pending} change${pending === 1 ? "" : "s"} on this device that never reached the cloud. Sign in as ${state.ownerName || "them"} and let APEX sync first.` };
    if (window.ApexStore && window.APEX_BACKUP_KEYS) await ApexStore.snapshot(window.APEX_BACKUP_KEYS, "before-player-switch");
    applying = true;
    try {
      ARRAYS.forEach(def => write(def.key, []));
      DOCS.forEach(k => remove(k));
      if (studyAvailable()) {
        for (const r of studyRecords.slice()) await databaseRequest("readwrite", "delete", r.id);
        studyRecords.length = 0;
      }
    } finally { applying = false; }
    linkDevice();
    refreshModules(new Set(ARRAYS.map(a => a.c).concat(["study", "doc:apexXPState", "doc:apexNotifyPrefs", "doc:apexFinanceSettings"])));
    const r = await syncNow("switch");
    return { ok: r.ok, message: r.ok ? "Switched. This device now holds your data." : r.message };
  }

  /* ---------- one sync cycle ---------- */
  let running = null, again = false;
  function syncNow(reason) {
    if (running) { again = true; return running; }
    running = (async () => {
      try { return await cycle(reason); }
      finally {
        running = null;
        if (again) { again = false; setTimeout(() => syncNow("follow-up"), 500); }
      }
    })();
    return running;
  }

  async function cycle(reason) {
    if (!ENABLED) return { ok: false, message: "Cloud is not set up." };
    if (!session) { setStatus("signedout"); return { ok: false, message: "Not signed in." }; }
    const link = linkState();
    if (link !== "linked") { setStatus("attention", link === "other" ? "This device holds another player's data." : "Choose whether to add this device's data to your account."); return { ok: false, message: "Device not linked." }; }
    markChanges();
    if (navigator.onLine === false) { setStatus("offline", "Offline. Changes are saved on this device and will sync when you reconnect."); return { ok: false, message: "Offline." }; }
    if (typeof studyReady !== "undefined") { try { await studyReady; } catch (e) {} }

    status.busy = true; setStatus("syncing");
    try {
      await ensureStudyUids();
      prepareXP();
      /* PUSH */
      const before = snapshotLocal();
      state.rejected = state.rejected.filter(r => Date.now() - Date.parse(r.at || 0) < REJECT_RETRY_MS);
      const changes = diff(before).filter(ch => !isRejected(ch));
      let stale = [];
      for (let i = 0; i < changes.length; i += 400) {
        const batch = changes.slice(i, i + 400);
        const res = await rpc("sync_push", { p_changes: batch.map(({ h, ...ch }) => ch), p_device: state.deviceId });
        if (res.now) state.offsetMs = Date.parse(res.now) - Date.now();
        const byKey = new Map(batch.map(ch => [ch.c + "\u0000" + ch.id, ch]));
        (res.applied || []).forEach(a => { const ch = byKey.get(a.c + "\u0000" + a.id); if (ch) { setShadow(a.c, a.id, ch.del ? null : ch.h); clearStamp(a.c, a.id); } });
        (res.rejected || []).forEach(r => {
          const ch = byKey.get(r.c + "\u0000" + r.id);
          if (ch) state.rejected.push({ c: r.c, id: r.id, h: ch.h, reason: r.reason, at: new Date().toISOString() });
        });
        stale = stale.concat(res.stale || []);
      }
      /* Where the server already had something newer, take the server's. */
      if (stale.length) { state.conflicts += stale.length; await applyRows(stale, snapshotLocal()); }

      /* PULL */
      let more = true, pulled = 0;
      while (more) {
        const res = await rpc("sync_pull", { p_since: state.cursor, p_limit: 500 });
        if (res.now) state.offsetMs = Date.parse(res.now) - Date.now();
        const rows = res.rows || [];
        if (rows.length) {
          /* Skip any record edited on this device while the sync was running;
             it will go up on the next cycle. */
          const now = snapshotLocal();
          const safeRows = rows.filter(row => {
            const was = before[row.c] ? before[row.c][row.id] : undefined, is = now[row.c] ? now[row.c][row.id] : undefined;
            return hashOf(was === undefined ? null : was) === hashOf(is === undefined ? null : is);
          });
          if (safeRows.length < rows.length) again = true;
          await applyRows(safeRows, now);
          pulled += safeRows.length;
        }
        state.cursor = res.next; more = !!res.more;
      }
      if (!state.lastSync) again = true;          // first sync: now push this device's settings
      state.lastSync = new Date().toISOString(); state.lastError = "";
      saveState();
      status.busy = false;
      setStatus("synced", pulled ? `Up to date. ${pulled} change${pulled === 1 ? "" : "s"} received.` : "Up to date.");
      /* 5.7: announced after EVERY successful cycle (apex:synced only fires
         when records arrive), so Rewards can recount after this device's own
         changes reach the server. */
      try { window.dispatchEvent(new CustomEvent("apex:sync-complete", { detail: { reason, pushed: changes.length, pulled } })); } catch (e) {}
      maybeAutoBackup();
      return { ok: true, pushed: changes.length, pulled };
    } catch (e) {
      status.busy = false;
      state.lastError = friendly(e); saveState();
      if (e.code === "offline" || e.code === "network") setStatus("offline", "Can't reach the server. Changes are kept on this device and will sync later.");
      else if (!session) setStatus("signedout", status.message);
      else setStatus("error", "Sync failed: " + friendly(e) + " Nothing was lost; APEX will try again.");
      return { ok: false, message: friendly(e) };
    }
  }

  /* ---------- when to sync ---------- */
  let debounce = null, markTimer = null;
  function scheduleSync(ms = 4000) {
    if (!ENABLED || !session || linkState() !== "linked") return;
    clearTimeout(markTimer); markTimer = setTimeout(markChanges, 800);
    if (navigator.onLine === false) { setStatus("offline", "Offline. Changes are saved on this device and will sync when you reconnect."); return; }
    clearTimeout(debounce); debounce = setTimeout(() => syncNow("change"), ms);
  }
  /* ApexStore reports failures, not successful writes, so successful writes
     of synced keys are observed here. Writes made by sync itself are ignored. */
  if (window.ApexStore && typeof ApexStore.write === "function" && !ApexStore.write.__apexSync) {
    const originalWrite = ApexStore.write;
    const observed = function (key, value) {
      const ok = originalWrite.apply(this, arguments);
      if (ok && !applying && SYNCED_KEYS.has(key)) scheduleSync();
      return ok;
    };
    observed.__apexSync = true;
    ApexStore.write = observed;
  }
  /* Study records are written to IndexedDB directly, so their save functions
     are wrapped to trigger a sync too. */
  ["saveStudyRecord", "removeStudyRecord", "updateStudyRecord"].forEach(name => {
    const original = window[name];
    if (typeof original !== "function") return;
    window[name] = async function () { const r = await original.apply(this, arguments); scheduleSync(); return r; };
  });
  window.addEventListener("online", () => scheduleSync(500));
  window.addEventListener("offline", () => { if (session) setStatus("offline", "Offline. Changes are saved on this device."); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleSync(1500); });
  setInterval(() => scheduleSync(0), 3 * 60 * 1000);

  /* ============================================================
     6. CLOUD BACKUPS
     ============================================================ */
  function buildPayload() {
    if (typeof apexBuildBackup !== "function") throw new CloudError("Backup builder unavailable.");
    const payload = apexBuildBackup();
    const text = stable({ ls: payload.localStorage, sr: payload.studyRecords });
    return { payload, checksum: fnv(text) + "-" + text.length, summary: payload.counts || null };
  }
  async function backupNow(kind = "manual") {
    try {
      const { payload, checksum, summary } = buildPayload();
      const r = await rpc("backup_create", { p_payload: payload, p_checksum: checksum, p_kind: kind,
                                              p_app_version: APP_VERSION, p_device: state.deviceId, p_summary: summary });
      if (r.ok && (r.id || r.duplicate)) { state.lastBackup = new Date().toISOString(); saveState(); emit(); }
      if (r.error === "too_large") return { ok: false, message: "Your data is too large for a cloud backup (over 8 MB). Export a local backup from Settings instead." };
      return { ok: !!r.ok, duplicate: !!r.duplicate, skipped: r.skipped || null,
               message: r.duplicate ? "Nothing has changed since the last cloud backup." : r.skipped ? "A recent automatic backup already exists." : "Cloud backup saved." };
    } catch (e) { return { ok: false, message: friendly(e) }; }
  }
  function maybeAutoBackup() {
    const now = Date.now();
    if (now - state.lastAutoBackupTry < 12 * 3600 * 1000) return;
    state.lastAutoBackupTry = now; saveState();
    backupNow("auto").then(r => { if (!r.ok) console.warn("APEX: automatic cloud backup:", r.message); });
  }
  async function listBackups() {
    try { return { ok: true, list: await rpc("backup_list") }; }
    catch (e) { return { ok: false, message: friendly(e), list: [] }; }
  }
  /* Restore uses the same checked import as a local backup file: it is
     validated first, a local snapshot is taken, and a cloud copy of the
     current data is saved as "pre-restore" so the restore can be undone. */
  async function restoreBackup(id, mode = "merge") {
    try {
      const b = await rpc("backup_get", { p_id: id });
      const check = typeof apexValidateBackup === "function" ? apexValidateBackup(b.payload) : { ok: false, problems: ["Validator unavailable."] };
      if (!check.ok) return { ok: false, message: "That backup failed its checks, so nothing was changed: " + check.problems.join(" ") };
      await backupNow("pre-restore");
      const file = new Blob([JSON.stringify(b.payload)], { type: "application/json" });
      const r = await apexImportBackup(file, mode);
      /* Every module re-reads its data on the reload, so none can write an
         old in-memory copy over what was just restored. */
      if (r && r.ok) {
        const note = String(r.message || "Restored.").replace(/\s*Reloading…\s*$/, "").trim();
        try { sessionStorage.setItem("apexSettingsNotice", note); } catch (e) {}
        setTimeout(() => location.reload(), 1200);
      }
      return r;
    } catch (e) { return { ok: false, message: friendly(e) }; }
  }

  /* ============================================================
     7. HEADER STATUS
     ============================================================ */
  function renderHeader() {
    const pill = document.querySelector(".system-status");
    if (!pill) return;
    const s = getStatus();
    const map = {
      off: ["● On this device", "local"], signedout: ["● Not signed in", "local"], idle: ["● Signed in", "ok"],
      synced: ["● Synced", "ok"], syncing: ["● Syncing…", "busy"], offline: ["● Offline", "warn"],
      error: ["● Sync error", "bad"], attention: ["● Action needed", "warn"]
    };
    const [text, tone] = map[s.state] || map.off;
    pill.textContent = text; pill.dataset.tone = tone;
    pill.title = s.message || (s.lastSync ? "Last synced " + new Date(s.lastSync).toLocaleString("en-IN") : "");
    pill.setAttribute("role", "button"); pill.tabIndex = 0;
    if (!pill.dataset.wired) {
      pill.dataset.wired = "1";
      const open = () => { if (window.apexOpenPage) apexOpenPage("settings"); setTimeout(() => { const c = document.getElementById("settingsAccount"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60); };
      pill.addEventListener("click", open);
      pill.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    }
  }

  /* ============================================================
     8. SETTINGS → ACCOUNT & SYNC
     ============================================================ */
  let view = "signin";
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  function field(label, type, id, attrs = {}) {
    const w = h("label", "acct-field"); w.htmlFor = id;
    const i = h("input"); i.type = type; i.id = id; Object.entries(attrs).forEach(([k, v]) => i.setAttribute(k, v));
    w.append(h("span", "", label), i); return w;
  }
  const val = id => (document.getElementById(id) || {}).value || "";
  /* The message is remembered, so a status update that redraws the card
     (for example sync starting right after sign-in) cannot erase it. */
  let lastMsg = { text: "", tone: "" };
  function say(text, tone) {
    lastMsg = { text: text || "", tone: tone || "" };
    const m = document.getElementById("acctMsg"); if (m) { m.textContent = lastMsg.text; m.dataset.tone = lastMsg.tone; }
  }
  async function busy(btn, fn) {
    const label = btn.textContent; btn.disabled = true; btn.textContent = "Please wait…";
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = label; }
  }
  const when = iso => iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";
  const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + " Mb" : Math.max(1, Math.round(n / 1024)) + " Kb";

  function renderAccount(root) {
    root = root || document.getElementById("settingsRoot");
    if (!root) return;
    const old = document.getElementById("settingsAccount");
    const card = h("section", "card settings-section acct-card"); card.id = "settingsAccount";
    card.appendChild(h("h3", "", "Account & sync"));
    const s = getStatus();

    if (!ENABLED) {
      card.appendChild(h("p", "muted-small", "Cloud accounts are not set up in this copy of APEX, so everything stays on this device. " +
        "Whoever builds this copy can turn them on by following docs/CLOUD-SETUP.md."));
    } else if (!session) {
      const tabs = h("div", "acct-tabs");
      [["signin", "Sign in"], ["signup", "Create account"], ["reset", "Forgot password"]].forEach(([v, l]) =>
        tabs.appendChild(b(l, "secondary" + (view === v ? " on" : ""), () => { view = v; lastMsg = { text: "", tone: "" }; renderAccount(); })));
      card.appendChild(tabs);
      const form = h("form", "acct-form"); form.noValidate = true;
      if (view === "signin") {
        form.append(field("Username or email", "text", "acctId", { autocomplete: "username", maxlength: "120" }),
                    field("Password", "password", "acctPw", { autocomplete: "current-password" }));
        const go = h("button", "", "Sign in"); go.type = "submit"; form.appendChild(go);
        form.addEventListener("submit", e => { e.preventDefault(); busy(go, async () => {
          const r = await signIn(val("acctId"), val("acctPw"));
          if (!r.ok) return say(r.message, "bad");
          afterSignIn();
        }); });
      } else if (view === "signup") {
        form.append(field("Username", "text", "acctUser", { autocomplete: "username", maxlength: "20", placeholder: "3–20 letters, numbers or _" }),
                    field("Email (for password resets only)", "email", "acctEmail", { autocomplete: "email" }),
                    field("Password (8 characters or more)", "password", "acctNewPw", { autocomplete: "new-password" }));
        const go = h("button", "", "Create account"); go.type = "submit"; form.appendChild(go);
        form.addEventListener("submit", e => { e.preventDefault(); busy(go, async () => {
          const r = await signUp({ username: val("acctUser"), email: val("acctEmail"), password: val("acctNewPw") });
          if (!r.ok) return say(r.message, "bad");
          if (r.signedIn) afterSignIn(); else { view = "signin"; renderAccount(); say(r.message, "ok"); }
        }); });
      } else {
        form.append(field("Email on your account", "email", "acctResetEmail", { autocomplete: "email" }));
        const send = b("Email me a code", "secondary", () => busy(send, async () => { const r = await sendResetCode(val("acctResetEmail")); say(r.message, r.ok ? "ok" : "bad"); }));
        form.append(send, field("6-digit code", "text", "acctCode", { inputmode: "numeric", maxlength: "6", autocomplete: "one-time-code" }),
                    field("New password", "password", "acctResetPw", { autocomplete: "new-password" }));
        const go = h("button", "", "Set new password"); go.type = "submit"; form.appendChild(go);
        form.addEventListener("submit", e => { e.preventDefault(); busy(go, async () => {
          const r = await resetWithCode(val("acctResetEmail"), val("acctCode"), val("acctResetPw"));
          if (!r.ok) return say(r.message, "bad");
          afterSignIn(r.message);
        }); });
      }
      card.appendChild(form);
      card.appendChild(h("p", "muted-small", "An account keeps your APEX data backed up and the same on every device you sign in on. APEX keeps working offline either way."));
    } else {
      const p = profile() || {};
      const link = linkState();
      const who = h("div", "acct-who");
      who.append(h("strong", "", p.username || "Signed in"), h("span", "", p.email || (session.user && session.user.email) || ""));
      card.appendChild(who);

      if (link === "ask" || link === "free") {
        const box = h("div", "acct-choice");
        box.appendChild(h("p", "", link === "ask"
          ? `This device already has APEX data. Add it to ${p.username || "your account"}? It will be merged with anything already in your account; nothing is deleted.`
          : `Link this device to ${p.username || "your account"} so your data syncs here.`));
        box.append(b(link === "ask" ? "Add this device's data" : "Link this device", "", () => { linkDevice(); renderAccount(); syncNow("linked").then(() => renderAccount()); }),
                   b("Not now — sign out", "secondary", async () => { await signOut(); renderAccount(); }));
        card.appendChild(box);
      } else if (link === "other") {
        const box = h("div", "acct-choice is-warning");
        box.appendChild(h("p", "", `The data on this device belongs to ${state.ownerName || "another player"}. It will not be added to your account.`));
        box.append(b(`Replace this device's data with mine`, "record-delete", async () => {
          if (!(await ApexDialog.confirm({ title: "Replace this device's data?", danger: true, confirmLabel: "Replace with mine",
            message: `${state.ownerName || "The other player"}'s data is removed from this device and yours is downloaded. Their data stays in their own account, and a snapshot of this device is kept in Settings → Data & backups → Automatic snapshots.` }))) return;
          switchPlayer().then(r => { renderAccount(); say(r.message, r.ok ? "ok" : "bad"); });
        }), b("Sign out", "secondary", async () => { await signOut(); renderAccount(); }));
        card.appendChild(box);
      } else {
        const grid = h("dl", "acct-grid");
        const row = (k, v) => { grid.append(h("dt", "", k), Object.assign(h("dd"), { textContent: v })); };
        row("Sync", { synced: "Up to date", syncing: "Syncing…", offline: "Offline — will sync later", error: "Problem — will retry", idle: "Waiting", attention: "Needs attention" }[s.state] || s.state);
        row("Last synced", when(s.lastSync));
        row("Changes waiting", String(pendingCount()));
        row("Last cloud backup", when(s.lastBackup));
        if (s.conflicts) row("Conflicts settled", `${s.conflicts} (the newer version was kept)`);
        if (s.rejected) row("Not synced", `${s.rejected} item${s.rejected === 1 ? "" : "s"} too large or invalid for the cloud; kept on this device`);
        const pidRow = h("dd", "acct-pid"), hidden = "•••• •••• ••";
        pidRow.textContent = hidden;
        pidRow.appendChild(b("Show", "secondary acct-reveal", e => {
          const shown = pidRow.firstChild.textContent !== hidden;
          pidRow.firstChild.textContent = shown ? hidden : (p.player_id || "—").replace(/(\d{4})(\d{4})(\d{2})/, "$1 $2 $3");
          e.target.textContent = shown ? "Show" : "Hide";
        }));
        grid.append(h("dt", "", "Player ID"), pidRow);
        card.appendChild(grid);
        if (s.message) card.appendChild(h("p", "muted-small acct-status", s.message));

        const actions = h("div", "settings-actions");
        const syncBtn = b("Sync now", "", () => busy(syncBtn, async () => { const r = await syncNow("manual"); renderAccount(); say(r.ok ? "Synced." : r.message, r.ok ? "ok" : "bad"); }));
        const bkBtn = b("Back up to cloud now", "secondary", () => busy(bkBtn, async () => { const r = await backupNow("manual"); renderAccount(); say(r.message, r.ok ? "ok" : "bad"); }));
        actions.append(syncBtn, bkBtn, b("Sign out", "secondary", async () => {
          const waiting = pendingCount();
          if (waiting && !(await ApexDialog.confirm({ title: "Sign out with changes waiting?", confirmLabel: "Sign out",
            message: `${waiting} change${waiting === 1 ? " has" : "s have"} not synced yet. They stay on this device and sync when you sign in again.` }))) return;
          await signOut(); renderAccount();
        }));
        card.appendChild(actions);

        /* Backups */
        const bk = h("details", "acct-details");
        bk.appendChild(h("summary", "", "Cloud backups"));
        const list = h("div", "acct-backups"); list.textContent = "Open to load your backups.";
        bk.appendChild(list);
        bk.addEventListener("toggle", async () => {
          if (!bk.open) return;
          list.textContent = "Loading…";
          const r = await listBackups();
          list.replaceChildren();
          if (!r.ok) { list.textContent = r.message; return; }
          if (!r.list.length) { list.textContent = "No cloud backups yet. APEX makes one automatically about once a day after syncing."; return; }
          list.appendChild(h("p", "muted-small", "Kept for about 15 days. The three newest are always kept."));
          r.list.forEach(x => {
            const line = h("div", "acct-backup");
            line.append(h("span", "", `${when(x.created_at)} · ${x.kind} · ${kb(x.size_bytes)}`),
              b("Restore", "secondary", async () => {
                let mode = await ApexDialog.choose({ title: "Restore this cloud backup?", record: { label: `${when(x.created_at)} · ${x.kind}`, lines: [kb(x.size_bytes)] },
                  options: [{ value: "merge", label: "Merge", hint: "adds what is in the backup and keeps everything here (recommended)", primary: true },
                            { value: "replace", label: "Replace", hint: "anything created after the backup is removed here and, after syncing, from your account", danger: true }] });
                if (mode === "replace" && !(await ApexDialog.confirm({ title: "Replace your data with this backup?", danger: true, confirmLabel: "Replace",
                  message: "A copy of your current data is saved to the cloud first." }))) mode = null;
                if (!mode) return;
                say("Restoring…");
                restoreBackup(x.id, mode).then(res => say(res.message || (res.ok ? "Restored." : "Restore failed."), res.ok ? "ok" : "bad"));
              }));
            list.appendChild(line);
          });
        });
        card.appendChild(bk);

        /* Account security */
        const sec = h("details", "acct-details");
        sec.appendChild(h("summary", "", "Username and password"));
        const f1 = h("div", "acct-inline");
        f1.append(field("New username", "text", "acctRename", { maxlength: "20", value: p.username || "" }));
        const rn = b("Change username", "secondary", () => busy(rn, async () => { const r = await changeUsername(val("acctRename")); if (r.ok) renderAccount(); say(r.message, r.ok ? "ok" : "bad"); }));
        f1.appendChild(rn);
        const f2 = h("div", "acct-inline");
        f2.append(field("New password", "password", "acctChangePw", { autocomplete: "new-password" }));
        const cp = b("Change password", "secondary", () => busy(cp, async () => { const r = await changePassword(val("acctChangePw")); say(r.message, r.ok ? "ok" : "bad"); if (r.ok) document.getElementById("acctChangePw").value = ""; }));
        f2.appendChild(cp);
        sec.append(f1, f2);
        card.appendChild(sec);
      }
    }
    const msg = h("p", "form-message acct-msg", lastMsg.text); msg.id = "acctMsg"; msg.dataset.tone = lastMsg.tone; msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
    card.appendChild(msg);
    if (old && old.parentNode) old.parentNode.replaceChild(card, old); else root.insertBefore(card, root.firstChild);
  }
  function afterSignIn(message) {
    renderAccount();
    const link = linkState();
    if (link === "free") { autoLink(); renderAccount(); }
    if (linkState() === "linked") syncNow("signin").then(() => renderAccount());
    if (message) say(message, "ok");
  }

  /* Settings is rebuilt each time it opens; add the account card first. */
  (function hookSettings() {
    const original = window.renderSettings;
    if (typeof original !== "function") return;
    window.renderSettings = function () { original.apply(this, arguments); try { renderAccount(); } catch (e) { console.error("Account settings:", e); } };
  })();
  listeners.add(() => { const c = document.getElementById("settingsAccount"); if (c && !document.activeElement?.closest?.("#settingsAccount")) renderAccount(); });

  /* ============================================================
     9. START
     ============================================================ */
  window.ApexCloud = {
    enabled: ENABLED, signUp, signIn, signOut, sendResetCode, resetWithCode, changePassword, changeUsername,
    checkUsername, profile, loadProfile, userId, status: getStatus, onStatus: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    syncNow, pendingCount, linkState, linkDevice, switchPlayer, backupNow, listBackups, restoreBackup,
    _internal: { snapshotLocal, diff, markChanges, mergeXP, normalizeXP, get state() { return state; }, hashOf, stable, http, rpc }
  };
  renderHeader();
  if (ENABLED && session) {
    const start = () => { loadProfile().finally(() => { emit(); if (!autoLink() && linkState() === "linked") syncNow("startup"); }); };
    if (window.ApexBoot) ApexBoot.step("cloud-sync", () => setTimeout(start, 300)); else setTimeout(start, 300);
  }
})();
