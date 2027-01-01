/* ==========================================
   APEX 5.8 — APEX CREDITS TOKEN AND COSMETICS

   THE TOKEN  Apex Credits have their own symbol: a hexagonal coin with the
   APEX peak inside. ApexToken.svg() draws it; ApexToken.amount(n) gives
   "[token] 120" as an element. Plain text that cannot hold a picture (a
   short notification, for example) says "120 credits" instead.

   COSMETICS  What you have equipped from the Apex Store. Ownership always
   comes from the server (ApexProgression.owns); this file only remembers
   which owned items are in use and applies them.

     apexCosmetics  { theme, style, accent, icon, font, badge, frame,
                      clockDigital, clockAnalogue, updatedAt }     synced

   Synced, so your look follows you to every device you sign in on. An item
   that is not owned on the current account is never applied (another
   player on the same device sees the standard look). 5.7 kept the theme,
   UI style and app icon on each device; those choices are carried over the
   first time 5.8 runs.
   ========================================== */
(() => {
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const SVGNS = "http://www.w3.org/2000/svg";

  /* ---------------- token ---------------- */
  function svg(cls) {
    const s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "apex-token" + (cls ? " " + cls : ""));
    s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
    const hex = document.createElementNS(SVGNS, "path");
    hex.setAttribute("d", "M12 2.2 20.5 7.1v9.8L12 21.8 3.5 16.9V7.1Z"); hex.setAttribute("class", "tk-rim");
    const inner = document.createElementNS(SVGNS, "path");
    inner.setAttribute("d", "M12 5.4 17.7 8.7v6.6L12 18.6 6.3 15.3V8.7Z"); inner.setAttribute("class", "tk-face");
    const peak = document.createElementNS(SVGNS, "path");
    peak.setAttribute("d", "M8.6 15.4 12 8.6l3.4 6.8M10.3 12.9h3.4"); peak.setAttribute("class", "tk-peak");
    s.append(hex, inner, peak);
    return s;
  }
  const fmtN = n => (Number(n) || 0).toLocaleString("en-IN");
  /* An amount with the token, e.g. [token] 1,250. `sign` adds + for gains. */
  function amount(n, opts = {}) {
    const span = h("span", "apex-amount" + (opts.cls ? " " + opts.cls : ""));
    span.appendChild(svg());
    const v = Number(n) || 0;
    span.appendChild(document.createTextNode((opts.sign && v > 0 ? "+" : "") + fmtN(v)));
    span.setAttribute("aria-label", `${opts.sign && v > 0 ? "plus " : ""}${fmtN(v)} Apex Credits`);
    return span;
  }
  const text = n => `${fmtN(n)} credit${Math.abs(Number(n)) === 1 ? "" : "s"}`;
  /* Replaces the text of an element with token + text, keeping it accessible. */
  function label(el, before, n, after) {
    el.replaceChildren();
    if (before) el.appendChild(document.createTextNode(before));
    el.appendChild(amount(n));
    if (after) el.appendChild(document.createTextNode(after));
    return el;
  }
  window.ApexToken = { svg, amount, text, label, fmt: fmtN };

  /* ---------------- cosmetics ---------------- */
  const KEY = "apexCosmetics";
  /* Every cosmetic APEX can apply. `free` ones need no purchase. */
  const SLOTS = {
    style:  { kind: "style", items: { rounded: "Soft corners", compact: "Compact", sharp: "Sharp edges", outline: "Outlined", glass: "Frosted glass" } },
    accent: { kind: "accent", items: { coral: "Coral", mint: "Mint", sky: "Sky", gold: "Gold", orchid: "Orchid", ice: "Ice" } },
    icon:   { kind: "icon", items: { ember: "Ember", glacier: "Glacier", forest: "Forest", violet: "Violet", mono: "Mono", gold: "Gold" } },
    font:   { kind: "font", items: { serif: "Serif", mono: "Mono", rounded: "Rounded" } },
    badge:  { kind: "badge", items: { scholar: "Scholar", bolt: "Bolt", flame: "Flame", target: "Bullseye", crown: "Crown", summit: "Summit" } },
    frame:  { kind: "frame", items: { steel: "Steel", ember: "Ember", aurora: "Aurora", gold: "Gold", legend: "Legend" } },
    clockDigital:  { kind: "clock", free: ["standard"], items: { standard: "Standard digital", segment: "Segment digital", neon: "Neon digital" } },
    clockAnalogue: { kind: "clock", free: ["classic"], items: { classic: "Classic dial", minimal: "Minimal dial", roman: "Roman dial", chrono: "Chronograph" } }
  };
  const ACCENTS = { coral: ["#ff6b5b", "#d9493a", "255,107,91"], mint: ["#34d399", "#059669", "52,211,153"], sky: ["#38bdf8", "#0284c7", "56,189,248"],
                    gold: ["#f5c04a", "#c8901a", "245,192,74"], orchid: ["#d16bf2", "#9d3cc0", "209,107,242"], ice: ["#dbeafe", "#93c5fd", "219,234,254"] };
  const SWATCH = { coral: "#ff6b5b", mint: "#34d399", sky: "#38bdf8", gold: "#f5c04a", orchid: "#d16bf2", ice: "#dbeafe" };
  const itemId = (slot, id) => `${SLOTS[slot].kind}-${id}`;
  const slotOfItem = item => {
    const [kind, ...rest] = String(item || "").split("-"); const id = rest.join("-");
    if (kind === "clock") return { slot: SLOTS.clockDigital.items[id] ? "clockDigital" : "clockAnalogue", id };
    const slot = Object.keys(SLOTS).find(s => SLOTS[s].kind === kind && !s.startsWith("clock"));
    return slot ? { slot, id } : (kind === "theme" ? { slot: "theme", id } : null);
  };
  const isFree = (slot, id) => !id || (SLOTS[slot] && (SLOTS[slot].free || []).includes(id));
  function owns(slot, id) {
    if (slot === "theme") return typeof apexThemeAllowed === "function" ? apexThemeAllowed(id) : id === "default";
    if (!SLOTS[slot] || (id && !SLOTS[slot].items[id])) return false;
    if (isFree(slot, id)) return true;
    return typeof apexOwnsItem === "function" ? apexOwnsItem(itemId(slot, id)) : false;
  }

  const lsGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  function rawPrefs() {
    let p = null;
    try { p = window.ApexStore ? ApexStore.read(KEY, null) : null; } catch (e) { p = null; }
    return p && typeof p === "object" && !Array.isArray(p) ? p : null;
  }
  /* 5.7 → 5.8: the device's theme, style and icon become the synced choice. */
  function migrate() {
    if (rawPrefs()) return;
    const theme = lsGet("apexTheme"), style = lsGet("apexUiStyle"), icon = lsGet("apexAppIcon");
    if (!theme && !style && !icon) return;
    try { ApexStore.write(KEY, { theme: theme || "default", style: style || "", icon: icon || "", migratedFrom: "5.7", updatedAt: new Date().toISOString() }); } catch (e) {}
  }
  /* What is equipped, with anything not owned on this account left out. */
  function get() {
    const p = rawPrefs() || {};
    const out = {};
    Object.keys(SLOTS).forEach(slot => {
      const v = typeof p[slot] === "string" ? p[slot] : "";
      out[slot] = v && SLOTS[slot].items[v] && owns(slot, v) ? v : "";
    });
    if (!out.clockDigital) out.clockDigital = "standard";
    if (!out.clockAnalogue) out.clockAnalogue = "classic";
    out.theme = typeof p.theme === "string" && owns("theme", p.theme) ? p.theme : "";
    return out;
  }
  function save(changes) {
    const p = { ...(rawPrefs() || {}), ...changes, updatedAt: new Date().toISOString() };
    let ok = false;
    try { ok = ApexStore.write(KEY, p); } catch (e) { ok = false; }
    /* Device copies, read before anything else loads (no flash of the old look). */
    try { if ("theme" in changes) localStorage.setItem("apexTheme", changes.theme || "default"); } catch (e) {}
    try { if ("style" in changes) { if (changes.style) localStorage.setItem("apexUiStyle", changes.style); else localStorage.removeItem("apexUiStyle"); } } catch (e) {}
    try { if ("icon" in changes) { if (changes.icon) localStorage.setItem("apexAppIcon", changes.icon); else localStorage.removeItem("apexAppIcon"); } } catch (e) {}
    return ok;
  }

  /* ---------- applying ---------- */
  const root = document.documentElement;
  function setAttr(name, v) { if (v) root.setAttribute(name, v); else root.removeAttribute(name); }
  function applyAccent(id) {
    setAttr("data-accent", id);
    const a = ACCENTS[id];
    if (a) { root.style.setProperty("--accent-main", a[0]); root.style.setProperty("--accent-dark", a[1]); root.style.setProperty("--accent-rgb", a[2]); }
    else ["--accent-main", "--accent-dark", "--accent-rgb"].forEach(v => root.style.removeProperty(v));
  }
  function iconUrl(id, size) { return id && SLOTS.icon.items[id] ? `icons/rewards/${id}-${size}.png` : `icons/apex-${size === 64 ? 192 : size}.png`; }
  let lastIcon = null;
  async function applyIcon(id) {
    if (lastIcon === (id || "")) return;
    lastIcon = id || "";
    let link = document.querySelector("link[rel~='icon']");
    if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
    link.href = iconUrl(id, 64);
    /* Windows app: the window and taskbar icon. */
    try {
      const T = window.__TAURI__;
      if (T && T.window && T.window.getCurrentWindow) {
        const bytes = new Uint8Array(await (await fetch(iconUrl(id, 192))).arrayBuffer());
        await T.window.getCurrentWindow().setIcon(bytes);
      }
    } catch (e) { console.warn("APEX: could not change the window icon", e); }
  }
  let preview = null;          // { slot, id } while previewing; never saved
  function apply() {
    const e = get();
    if (preview) e[preview.slot] = preview.id;
    if (typeof apexApplyTheme === "function") apexApplyTheme(e.theme || (typeof apexGetTheme === "function" ? apexGetTheme() : "default"));
    setAttr("data-style", e.style); applyAccent(e.accent); setAttr("data-font", e.font);
    setAttr("data-frame", e.frame); setAttr("data-badge", e.badge);
    applyIcon(e.icon);
    paintMarks();
    try { window.dispatchEvent(new CustomEvent("apex:cosmetics", { detail: e })); } catch (x) {}
    return e;
  }
  function equip(slot, id) {
    if (slot === "theme") { if (typeof apexSetTheme === "function" && apexSetTheme(id)) { save({ theme: id }); apply(); return true; } return false; }
    if (!SLOTS[slot] || (id && !owns(slot, id))) return false;
    preview = null; save({ [slot]: id || "" }); apply(); return true;
  }
  const unequip = slot => equip(slot, slot === "clockDigital" ? "standard" : slot === "clockAnalogue" ? "classic" : "");
  const startPreview = (slot, id) => { preview = { slot, id }; if (slot === "theme" && typeof apexApplyTheme === "function") apexApplyTheme(id); apply(); };
  const endPreview = () => { if (!preview) return; preview = null; apply(); };
  const equipped = () => { const e = get(); if (preview) e[preview.slot] = preview.id; return e; };

  /* ---------- badges and the player mark ---------- */
  const BADGES = {
    scholar: "M4 6.5c2.7-1.2 5.3-1.2 8 .4 2.7-1.6 5.3-1.6 8-.4v11c-2.7-1.2-5.3-1.2-8 .4-2.7-1.6-5.3-1.6-8-.4zM12 6.9v11",
    bolt: "M13.5 2.5 5.5 13.5h6l-1 8 8-11h-6z",
    flame: "M12 21.5c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.6-5.6 3.7-8.8 1.8 1.4 2.5 3.1 2.6 4.5 1-1.2 1.4-2.6 1.4-4.5 2.6 1.9 5.3 5.2 5.3 8.8 0 3.6-2.6 6.2-6.5 6.2z",
    target: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zm0 4a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm0 3.3a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z",
    crown: "M3.5 8 8 11.5 12 5l4 6.5L20.5 8 19 18H5zM5 20.5h14",
    summit: "M2.5 19.5 9 8.5l3.5 5.5 2.5-3.5 6.5 9zM9 8.5l1.6 2.6"
  };
  function badgeSvg(id) {
    const s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "apex-badge badge-" + id); s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", BADGES[id] || ""); s.appendChild(p);
    return s;
  }
  /* A round mark with the player's initial, the equipped frame around it and
     the equipped badge beside it. Elements with data-apex-mark are kept up
     to date when the equipment changes. */
  function playerMark(name) {
    const wrap = h("span", "apex-mark"); wrap.dataset.apexMark = name || "";
    paintMark(wrap);
    return wrap;
  }
  function paintMark(wrap) {
    const e = equipped();
    const name = wrap.dataset.apexMark || "";
    wrap.replaceChildren();
    const ring = h("span", "apex-mark-ring" + (e.frame ? " frame-" + e.frame : ""));
    ring.appendChild(h("span", "apex-mark-face", (name.trim()[0] || "A").toUpperCase()));
    wrap.appendChild(ring);
    if (e.badge) { const b = h("span", "apex-mark-badge"); b.appendChild(badgeSvg(e.badge)); b.title = SLOTS.badge.items[e.badge] + " badge"; wrap.appendChild(b); }
    wrap.setAttribute("aria-label", `Player mark${e.frame ? ", " + SLOTS.frame.items[e.frame] + " frame" : ""}${e.badge ? ", " + SLOTS.badge.items[e.badge] + " badge" : ""}`);
  }
  function paintMarks() { document.querySelectorAll("[data-apex-mark]").forEach(paintMark); }

  window.ApexCosmetics = { SLOTS, SWATCH, ACCENTS, get, equipped, equip, unequip, apply, owns, isFree, itemId, slotOfItem, startPreview, endPreview,
                           previewing: () => preview, iconUrl, badgeSvg, playerMark, paintMarks, _save: save, KEY };

  migrate();
  apply();
  window.addEventListener("apex:synced", e => { const t = (e.detail && e.detail.touched) || []; if (t.includes("doc:" + KEY)) apply(); });
})();
