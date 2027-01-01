/* ==========================================
   APEX 5.7 — QUOTES WINDOW, AND APPEARANCE & WALLPAPER

   QUOTES  A page of its own with the built-in APEX quotes and your own
   quotes shown apart. Your quotes are the same list as before
   (apexQuoteLibrary), which syncs to your account and is in every backup;
   this page only views and manages it through ApexQuotes.

   APPEARANCE & WALLPAPER  Themes, a background (one of APEX's wallpapers or
   a photo of your own), how dim and soft it is, and the clock.
     apexWallpaper  { kind: "none"|"preset"|"photo", preset, dim, blur }  synced
     The photo itself is kept on this device only (IndexedDB "APEXMEDIA"):
     photos are too large to sync. Another device without it uses the
     default background until you choose a photo there too.
   ========================================== */
(() => {
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const read = (k, f) => (window.ApexStore ? ApexStore.read(k, f) : f);
  const write = (k, v) => (window.ApexStore ? ApexStore.write(k, v) : false);

  /* ==================================================================
     QUOTES
     ================================================================== */
  let qTab = "personal", qSearch = "", qShown = 60;
  function renderQuotes() {
    const root = $("quotesRoot"); if (!root || !window.ApexQuotes) return;
    const Q = window.ApexQuotes;
    root.replaceChildren();
    const all = Q.list(), personal = all.filter(q => q.source === "personal"), builtin = all.filter(q => q.source !== "personal");
    const bar = h("div", "an-bar");
    const tabs = h("div", "rw-tabs"); tabs.setAttribute("role", "tablist");
    [["personal", `Your quotes (${personal.length})`], ["builtin", `APEX quotes (${builtin.length})`]].forEach(([v, l]) => {
      const t = b(l, "secondary" + (qTab === v ? " on" : ""), () => { qTab = v; qShown = 60; renderQuotes(); });
      t.setAttribute("role", "tab"); t.setAttribute("aria-selected", String(qTab === v)); t.dataset.tab = v; tabs.appendChild(t);
    });
    const search = h("input"); search.type = "search"; search.placeholder = "Search quotes or authors"; search.value = qSearch; search.id = "qvSearch"; search.setAttribute("aria-label", "Search quotes");
    search.addEventListener("input", () => { qSearch = search.value; qShown = 60; drawList(); });
    bar.append(tabs, search); root.appendChild(bar);
    const info = h("p", "muted-small qv-info"); root.appendChild(info);
    const signedIn = window.ApexCloud && ApexCloud.enabled && ApexCloud.status().signedIn;
    const acts = h("div", "settings-actions");
    if (qTab === "personal") acts.appendChild(b("Add a quote", "", addQuote));
    acts.appendChild(b("Manage in Settings", "secondary", () => { apexOpenPage("settings"); setTimeout(() => { const x = document.querySelector("[data-settings-section='quotes'], #settingsQuotes"); if (x && x.click) x.click(); }, 60); }));
    root.appendChild(acts);
    const listBox = h("div", "qv-list"); listBox.id = "qvList"; root.appendChild(listBox);
    function drawList() {
      const src = qTab === "personal" ? personal : builtin;
      const q = qSearch.trim().toLowerCase();
      const items = q ? src.filter(x => (x.text + " " + (x.author || "")).toLowerCase().includes(q)) : src;
      info.textContent = qTab === "personal"
        ? (signedIn ? "Quotes you added. They sync to your account, so they are on every device you sign in on." : "Quotes you added. Sign in to keep them in your account and on your other devices.")
        : "The quotes that come with APEX. Edits and removals you make are kept separately, so an update never undoes them.";
      listBox.replaceChildren();
      if (!items.length) { listBox.appendChild(h("p", "empty-state", q ? "No quotes match your search." : qTab === "personal" ? "You have not added any quotes yet. Add one, or import a .txt file in Settings → Quotes." : "No built-in quotes are available.")); return; }
      items.slice(0, qShown).forEach(x => {
        const card = h("figure", "qv-card" + (x.source === "personal" ? " is-mine" : ""));
        card.append(h("blockquote", "", `“${x.text}”`), h("figcaption", "", x.author || "Unknown"));
        if (x.source === "personal") {
          const a = h("div", "qv-actions");
          a.append(b("Edit", "secondary", () => editQuote(x)), b("Delete", "record-delete", () => deleteQuote(x)));
          card.appendChild(a);
        } else if (x.edited) card.appendChild(h("small", "qv-tag", "Edited by you"));
        listBox.appendChild(card);
      });
      if (items.length > qShown) listBox.appendChild(b(`Show more (${items.length - qShown})`, "secondary", () => { qShown += 60; drawList(); }));
    }
    drawList();
  }
  async function addQuote() {
    const v = await ApexDialog.form({ title: "Add a quote", fields: [{ name: "text", label: "Quote", type: "textarea", required: true, maxlength: 400 }, { name: "author", label: "Author", maxlength: 80 }] });
    if (!v) return;
    const r = ApexQuotes.add(v.text, v.author);
    ApexDialog.notify(r.ok ? "Quote added." : r.message, r.ok ? "ok" : "bad");
    if (r.ok) { qTab = "personal"; renderQuotes(); try { showDailyQuote(); } catch (e) {} }
  }
  async function editQuote(x) {
    const v = await ApexDialog.form({ title: "Edit quote", record: { label: `“${x.text}”`, lines: [x.author] },
      fields: [{ name: "text", label: "Quote", type: "textarea", required: true, value: x.text, maxlength: 400 }, { name: "author", label: "Author", value: x.author || "", maxlength: 80 }] });
    if (!v) return;
    const r = ApexQuotes.update(x.id, v.text, v.author);
    ApexDialog.notify(r.ok ? "Quote updated." : r.message, r.ok ? "ok" : "bad");
    renderQuotes(); try { showDailyQuote(); } catch (e) {}
  }
  async function deleteQuote(x) {
    const ok = await ApexDialog.confirm({ title: "Delete this quote?", danger: true, confirmLabel: "Delete quote", message: "It is removed from your quotes on every device.", record: { label: `“${x.text}”`, lines: [x.author || "Unknown"] } });
    if (!ok) return;
    const r = ApexQuotes.remove(x.id);
    ApexDialog.notify(r.ok ? "Quote deleted." : r.message, r.ok ? "ok" : "bad");
    renderQuotes(); try { showDailyQuote(); } catch (e) {}
  }

  /* ==================================================================
     WALLPAPER
     ================================================================== */
  const WP_KEY = "apexWallpaper";
  const PRESETS = [
    { id: "aurora", name: "Aurora", css: "radial-gradient(120% 80% at 10% 0%, rgba(34,211,238,.38), transparent 60%), radial-gradient(90% 70% at 90% 20%, rgba(139,92,246,.42), transparent 60%), radial-gradient(80% 60% at 50% 100%, rgba(16,185,129,.28), transparent 65%), #070b14" },
    { id: "dusk", name: "Dusk", css: "linear-gradient(160deg, #1b1033 0%, #3a1747 38%, #7a2a3a 72%, #d9783b 100%)" },
    { id: "deep-sea", name: "Deep sea", css: "radial-gradient(100% 60% at 50% 0%, rgba(14,165,233,.35), transparent 70%), linear-gradient(180deg, #04121f 0%, #061a2e 55%, #020812 100%)" },
    { id: "ember", name: "Ember", css: "radial-gradient(90% 70% at 15% 85%, rgba(239,51,64,.45), transparent 60%), radial-gradient(70% 60% at 85% 15%, rgba(255,140,40,.32), transparent 60%), #0c0707" },
    { id: "graphite", name: "Graphite", css: "radial-gradient(1px 1px at 50% 50%, rgba(255,255,255,.12) 1px, transparent 1.5px) 0 0 / 22px 22px, linear-gradient(180deg, #15181d, #0b0d10)" },
    { id: "night-track", name: "Night track", css: "repeating-linear-gradient(115deg, transparent 0 46px, rgba(239,51,64,.10) 46px 48px), radial-gradient(80% 60% at 70% 20%, rgba(54,120,255,.30), transparent 65%), #080b12" }
  ];
  const wpPrefs = () => { const p = read(WP_KEY, null); const o = p && typeof p === "object" ? p : {};
    return { kind: ["none", "preset", "photo"].includes(o.kind) ? o.kind : "none", preset: PRESETS.some(x => x.id === o.preset) ? o.preset : "aurora",
             dim: Math.max(0, Math.min(85, Number(o.dim) >= 0 ? Number(o.dim) : 35)), blur: Math.max(0, Math.min(24, Number(o.blur) >= 0 ? Number(o.blur) : 0)) }; };
  const saveWp = p => write(WP_KEY, { ...p, updatedAt: new Date().toISOString() });
  /* The photo: one image in its own small database on this device. */
  let mdb = null;
  function media() {
    if (mdb) return mdb;
    mdb = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error("This device cannot store a photo."));
      const rq = indexedDB.open("APEXMEDIA", 1);
      rq.onupgradeneeded = e => { const d = e.target.result; if (!d.objectStoreNames.contains("media")) d.createObjectStore("media"); };
      rq.onsuccess = e => res(e.target.result); rq.onerror = () => rej(rq.error);
    });
    return mdb;
  }
  const mediaOp = (mode, fn) => media().then(d => new Promise((res, rej) => { const t = d.transaction("media", mode), s = t.objectStore("media"); let out; const r = fn(s); if (r) r.onsuccess = () => { out = r.result; }; t.oncomplete = () => res(out); t.onerror = () => rej(t.error); }));
  const getPhoto = () => mediaOp("readonly", s => s.get("wallpaper")).catch(() => null);
  const setPhoto = v => mediaOp("readwrite", s => (v ? s.put(v, "wallpaper") : s.delete("wallpaper")));
  let photoUrl = null;
  async function applyWallpaper() {
    const p = wpPrefs();
    let layer = $("apexWallpaper");
    if (!layer) { layer = h("div", "apex-wallpaper"); layer.id = "apexWallpaper"; layer.setAttribute("aria-hidden", "true"); document.body.prepend(layer); }
    let bg = null;
    if (p.kind === "preset") bg = PRESETS.find(x => x.id === p.preset).css;
    if (p.kind === "photo") { const ph = await getPhoto(); if (ph && ph.dataUrl) bg = `center / cover no-repeat url("${ph.dataUrl}")`; }
    document.documentElement.classList.toggle("has-wallpaper", !!bg);
    layer.style.setProperty("--wp", bg || "none");
    layer.style.setProperty("--wp-dim", String(p.dim / 100));
    layer.style.setProperty("--wp-blur", p.blur + "px");
    layer.hidden = !bg;
    return !!bg;
  }
  /* Large photos are scaled to fit 2560 px and saved as JPEG, so they load
     quickly and fit in storage. */
  function readPhoto(file) {
    return new Promise((res, rej) => {
      if (!/^image\//.test(file.type || "")) return rej(new Error("Choose an image file (JPG, PNG or WebP)."));
      if (file.size > 25 * 1024 * 1024) return rej(new Error("That image is over 25 MB. Choose a smaller one."));
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 2560 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res({ dataUrl: c.toDataURL("image/jpeg", 0.86), w: c.width, h: c.height, name: file.name, savedAt: new Date().toISOString() });
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("That image could not be read.")); };
      img.src = url;
    });
  }

  function renderAppearance() {
    const root = $("appearanceRoot"); if (!root) return;
    root.replaceChildren();
    const p = wpPrefs();
    /* 1. Background */
    const bgCard = h("section", "card ap-card"); bgCard.appendChild(h("h3", "", "Background"));
    bgCard.appendChild(h("p", "muted-small", "Shown behind every page. The cards stay readable on top of it."));
    const grid = h("div", "ap-grid"); grid.setAttribute("role", "radiogroup"); grid.setAttribute("aria-label", "Background");
    const tile = (id, name, css, on, fn) => {
      const t = h("button", "ap-tile" + (on ? " on" : "")); t.type = "button"; t.setAttribute("role", "radio"); t.setAttribute("aria-checked", String(on)); t.dataset.wp = id;
      const sw = h("span", "ap-swatch"); if (css) sw.style.background = css; else sw.classList.add("is-default");
      t.append(sw, h("span", "ap-name", name)); t.addEventListener("click", fn); return t;
    };
    grid.appendChild(tile("none", "APEX default", null, p.kind === "none", () => { saveWp({ ...p, kind: "none" }); applyWallpaper(); renderAppearance(); }));
    PRESETS.forEach(x => grid.appendChild(tile(x.id, x.name, x.css, p.kind === "preset" && p.preset === x.id, () => { saveWp({ ...p, kind: "preset", preset: x.id }); applyWallpaper(); renderAppearance(); })));
    const photoTile = tile("photo", "Your photo", null, p.kind === "photo", async () => { const ph = await getPhoto(); if (ph) { saveWp({ ...p, kind: "photo" }); applyWallpaper(); renderAppearance(); } else pick.click(); });
    getPhoto().then(ph => { if (ph && ph.dataUrl) { const sw = photoTile.querySelector(".ap-swatch"); sw.classList.remove("is-default"); sw.style.background = `center / cover url("${ph.dataUrl}")`; } });
    grid.appendChild(photoTile);
    bgCard.appendChild(grid);
    const pick = h("input"); pick.type = "file"; pick.accept = "image/*"; pick.hidden = true; pick.id = "apPhotoFile";
    const msg = h("p", "form-message"); msg.setAttribute("role", "status");
    pick.addEventListener("change", async () => {
      const f = pick.files && pick.files[0]; pick.value = ""; if (!f) return;
      msg.textContent = "Preparing your photo…";
      try { const ph = await readPhoto(f); await setPhoto(ph); saveWp({ ...wpPrefs(), kind: "photo" }); await applyWallpaper(); renderAppearance(); ApexDialog.notify("Wallpaper set.", "ok"); }
      catch (e) { msg.textContent = (e && e.message) || "That photo could not be used."; }
    });
    const row = h("div", "settings-actions");
    row.append(b("Choose a photo", "secondary", () => pick.click()));
    getPhoto().then(ph => { if (ph) row.appendChild(b("Remove my photo", "record-delete", async () => {
      if (!(await ApexDialog.confirm({ title: "Remove your wallpaper photo?", danger: true, confirmLabel: "Remove", message: "Only this device's copy is removed. APEX goes back to its default background." }))) return;
      await setPhoto(null); const q = wpPrefs(); if (q.kind === "photo") saveWp({ ...q, kind: "none" }); await applyWallpaper(); renderAppearance(); })); });
    const watch = read("apexWatch", null);
    if (watch && typeof watch.image === "string" && watch.image.startsWith("data:image/")) row.appendChild(b("Use my old watch photo", "secondary", async () => {
      await setPhoto({ dataUrl: watch.image, name: "watch", savedAt: new Date().toISOString() }); saveWp({ ...wpPrefs(), kind: "photo" }); await applyWallpaper(); renderAppearance(); }));
    bgCard.append(row, pick, msg);
    /* dim and blur */
    const adj = h("div", "ap-adjust");
    const slider = (label, key, max, unit) => {
      const w = h("label", "ap-slider"); const val = h("strong", "", `${p[key]}${unit}`);
      const r = h("input"); r.type = "range"; r.min = "0"; r.max = String(max); r.value = String(p[key]); r.id = "ap-" + key;
      r.addEventListener("input", () => { val.textContent = `${r.value}${unit}`; const layer = $("apexWallpaper"); if (layer) layer.style.setProperty(key === "dim" ? "--wp-dim" : "--wp-blur", key === "dim" ? String(r.value / 100) : r.value + "px"); });
      r.addEventListener("change", () => { saveWp({ ...wpPrefs(), [key]: Number(r.value) }); });
      const top = h("span", "ap-slider-top"); top.append(h("span", "", label), val); w.append(top, r); return w;
    };
    adj.append(slider("Dim", "dim", 85, "%"), slider("Soften (blur)", "blur", 24, " px"));
    if (p.kind === "none") adj.classList.add("is-off");
    bgCard.appendChild(adj);
    root.appendChild(bgCard);

    /* 2. Theme */
    const themeCard = h("section", "card ap-card"); themeCard.appendChild(h("h3", "", "Theme"));
    themeCard.appendChild(h("p", "muted-small", "Colours for buttons, charts and highlights. Reward themes unlock in the Apex Store."));
    const tg = h("div", "ap-grid ap-themes");
    const themes = typeof APEX_THEMES !== "undefined" ? APEX_THEMES : [];
    const cur = typeof apexGetTheme === "function" ? apexGetTheme() : "default";
    themes.forEach(t => {
      const owned = typeof apexThemeAllowed === "function" ? apexThemeAllowed(t.id) : !t.item;
      const btn = h("button", "ap-tile" + (cur === t.id ? " on" : "") + (owned ? "" : " is-locked")); btn.type = "button"; btn.dataset.theme = t.id;
      const sw = h("span", "ap-swatch ap-dots"); t.dots.forEach(c => { const i = h("i"); i.style.background = c; sw.appendChild(i); });
      btn.append(sw, h("span", "ap-name", t.name + (owned ? "" : " 🔒")));
      btn.setAttribute("aria-label", `${t.name}${owned ? "" : ", locked"}${cur === t.id ? ", in use" : ""}`);
      btn.addEventListener("click", () => {
        if (owned) { apexSetTheme(t.id); renderAppearance(); ApexDialog.notify(`Theme: ${t.name}.`, "ok"); }
        else { apexOpenPage("rewards"); if (window.ApexProgression) ApexProgression.showTab("store"); }
      });
      tg.appendChild(btn);
    });
    themeCard.appendChild(tg); root.appendChild(themeCard);

    /* 3. Clock (5.8: digital or analogue, with faces) */
    const clockCard = h("section", "card ap-card"); clockCard.appendChild(h("h3", "", "Home clock"));
    clockCard.appendChild(h("p", "muted-small", "Digital or analogue, its face, colour and 12- or 24-hour time. Changes show at once and sync to your account."));
    const H = window.ApexHome;
    if (H && H.clockPrefs) {
      const cp = H.clockPrefs();
      const cg = h("div", "ap-grid"); cg.setAttribute("role", "radiogroup"); cg.setAttribute("aria-label", "Clock appearance");
      [["digital", "Digital"], ["analogue", "Analogue"]].forEach(([v, l]) => {
        const t = h("button", "ap-tile" + (cp.style === v ? " on" : "")); t.type = "button"; t.setAttribute("role", "radio"); t.setAttribute("aria-checked", String(cp.style === v)); t.dataset.clockStyle = v;
        const sw = h("span", "ap-swatch ap-clock-swatch"); sw.appendChild(H.clockSample(v, H.faceFor(v), true));
        t.append(sw, h("span", "ap-name", l));
        t.addEventListener("click", () => { H.setClockStyle(v); renderAppearance(); });
        cg.appendChild(t);
      });
      clockCard.appendChild(cg);
    }
    clockCard.appendChild(b("Faces, colour and format", "secondary", () => { if (H && H.customiseClock) H.customiseClock().then(() => renderAppearance()); }));
    root.appendChild(clockCard);
  }

  /* ---------- wiring ---------- */
  (window.APEX_PAGE_HOOKS = window.APEX_PAGE_HOOKS || []).push(name => { if (name === "quotes") renderQuotes(); if (name === "appearance") renderAppearance(); });
  window.addEventListener("apex:synced", e => {
    const t = (e.detail && e.detail.touched) || [];
    if (t.includes("doc:apexWallpaper")) applyWallpaper();
    if (t.includes("doc:apexClock") || t.includes("doc:apexCosmetics")) { const p = $("appearancePage"); if (p && !p.hidden) renderAppearance(); }
    if (t.includes("quotes")) { const p = $("quotesPage"); if (p && !p.hidden) renderQuotes(); }
  });
  window.ApexPages57 = { renderQuotes, renderAppearance, applyWallpaper, PRESETS, _getPhoto: getPhoto };
  const start = () => { applyWallpaper(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
