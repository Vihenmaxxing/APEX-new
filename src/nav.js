/* ==========================================
   APEX 5.6 — NAVIGATION AND SETTINGS LAYOUT (Part 4)

   * Marks the current page in the sidebar / tab bar (aria-current).
   * Runs the phone "More" sheet.
   * Hides and shows the sidebar on wide screens (button and Ctrl+B).
   * Arranges Settings into sections:
       Account & sync · Appearance · Rewards · Quotes · Alarm · Data & backups · About
     The cards themselves are still built by the modules that own them
     (cloud.js, platform.js, progression.js, quotes.js); this file only puts
     them in order and adds the Rewards and About cards.
   The nav buttons carry data-open-page, so the existing router opens pages;
   nothing here changes how a page is opened.
   ========================================== */
(() => {
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const TABS = new Set(["home", "study", "fitness", "rewards"]);

  /* ---------- current page ---------- */
  let current = "home";
  function setCurrent(name) {
    current = name || "home";
    document.querySelectorAll(".apex-nav-item[data-nav]").forEach(el => {
      if (el.dataset.nav === current) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
    });
    const more = $("apexNavMore");
    if (more) { if (!TABS.has(current)) more.setAttribute("aria-current", "page"); else more.removeAttribute("aria-current"); }
    closeSheet();
  }
  function hookRouter() {
    const open = window.apexOpenPage;
    if (typeof open !== "function" || open.__nav) return;
    const wrapped = function (name) { const r = open.apply(this, arguments); setCurrent(name); return r; };
    Object.keys(open).forEach(k => { wrapped[k] = open[k]; });
    wrapped.__nav = true; window.apexOpenPage = wrapped;
    const active = document.querySelector(".page-view.active-page");
    setCurrent(active ? active.dataset.pageSection : "home");
  }
  /* The router binds its buttons to its own function, so clicks are
     observed too; this runs after the router's handler. */
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-open-page],[data-go-home]");
    if (!t) return;
    setTimeout(() => setCurrent(t.hasAttribute("data-go-home") ? "home" : t.dataset.openPage), 0);
  });

  /* ---------- the "More" sheet (phones) ---------- */
  let lastFocus = null;
  function openSheet() {
    const s = $("apexSheet"); if (!s) return;
    lastFocus = document.activeElement; s.hidden = false;
    const first = s.querySelector(".apex-nav-item"); if (first) first.focus();
  }
  function closeSheet() {
    const s = $("apexSheet"); if (!s || s.hidden) return;
    s.hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function wireSheet() {
    const more = $("apexNavMore"), s = $("apexSheet");
    if (more) more.addEventListener("click", openSheet);
    if (s) s.addEventListener("click", e => { if (e.target === s) closeSheet(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
  }

  /* ---------- hide / show the sidebar (wide screens) ----------
     The choice is kept on this device only (it is not synced or backed up).
     Ctrl+B does the same as the button, except while typing in a box. */
  const NAV_KEY = "apexSidebarCollapsed";
  const root = document.documentElement;
  const isCollapsed = () => root.classList.contains("apex-nav-collapsed");
  function labelNav() {
    const collapsed = isCollapsed();
    const t = $("apexNavToggle");
    if (t) {
      const text = collapsed ? "Show sidebar" : "Hide sidebar";
      t.setAttribute("aria-expanded", String(!collapsed));
      t.setAttribute("aria-label", text);
      t.title = text + " (Ctrl+B)";
    }
    /* With only icons showing, hovering one shows its name. */
    document.querySelectorAll("#apexNav .apex-nav-item[data-nav]").forEach(el => {
      const name = el.querySelector("span");
      if (collapsed && name) el.title = name.textContent.trim(); else el.removeAttribute("title");
    });
  }
  function setCollapsed(on) {
    root.classList.toggle("apex-nav-collapsed", !!on);
    try { if (on) localStorage.setItem(NAV_KEY, "1"); else localStorage.removeItem(NAV_KEY); } catch (e) {}
    labelNav();
  }
  const toggleNav = () => setCollapsed(!isCollapsed());
  function wireNavToggle() {
    let saved = false;
    try { saved = localStorage.getItem(NAV_KEY) === "1"; } catch (e) {}
    if (saved) {
      /* Restore without the slide animation when the app opens. */
      root.classList.add("apex-nav-instant", "apex-nav-collapsed");
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("apex-nav-instant")));
    }
    labelNav();
    const t = $("apexNavToggle");
    if (t) t.addEventListener("click", toggleNav);
    document.addEventListener("keydown", e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key || "").toLowerCase() !== "b") return;
      const el = e.target;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (!window.matchMedia("(min-width: 1100px)").matches) return;
      e.preventDefault(); toggleNav();
    });
  }

  /* ---------- Settings ---------- */
  const readCache = () => { try { return JSON.parse(localStorage.getItem("apexProgressionCache") || "null") || {}; } catch (e) { return {}; } };
  function rewardThemesCard() {
    const card = h("div", "card"); card.id = "settingsRewardThemes";
    card.appendChild(h("h3", "", "Reward themes"));
    card.appendChild(h("p", "muted-small", "Preview any theme on this screen; previews are never saved. Themes you own can be used straight away."));
    const themes = (typeof APEX_THEMES !== "undefined" ? APEX_THEMES : []).filter(t => t.item);
    const catalogue = readCache().catalogue || [];
    const prog = window.ApexProgression && ApexProgression.data();
    const grid = h("div", "set-themes");
    themes.forEach(t => {
      const item = catalogue.find(i => i.id === t.item) || { id: t.item, kind: "theme", name: t.name, purchasable: false };
      const owned = typeof apexOwnsItem === "function" && apexOwnsItem(t.item);
      const row = h("div", "set-theme" + (owned ? " is-owned" : ""));
      const sw = h("div", "rw-swatch"); t.dots.forEach(c => { const i = h("i"); i.style.background = c; sw.appendChild(i); });
      let req;
      if (owned) req = apexGetTheme() === t.id ? "Owned · in use" : "Owned";
      else if (item.unlock_level) req = `Unlocks at level ${item.unlock_level}` + (prog ? ` (you are level ${prog.level})` : "");
      else if (item.unlock_milestone) { const m = prog && (prog.milestones || []).find(x => x.id === item.unlock_milestone); req = `Earned with the “${m ? m.title : "milestone"}” milestone`; }
      else if (item.purchasable) req = `${window.ApexToken ? ApexToken.text(item.price) : item.price + " credits"} in the Apex Store`;
      else req = "Unlock it in the Apex Store";
      row.append(sw, h("strong", "", t.name), h("small", "", req));
      const acts = h("div", "set-theme-actions");
      if (owned) { if (apexGetTheme() !== t.id) acts.appendChild(b("Use", "", () => { apexSetTheme(t.id); organizeSettings(); })); }
      else acts.appendChild(b("Preview", "secondary", () => { if (window.ApexProgression) ApexProgression.startPreview(item); }));
      row.appendChild(acts); grid.appendChild(row);
    });
    card.appendChild(grid);
    const go = b("Open the Apex Store", "secondary", () => { apexOpenPage("rewards"); if (window.ApexProgression) ApexProgression.showTab("store"); });
    go.style.marginTop = "14px"; card.appendChild(go);
    return card;
  }
  function aboutCard() {
    const card = h("div", "card set-about"); card.id = "settingsAbout";
    card.appendChild(h("h3", "", "About APEX"));
    const where = window.APEX_PLATFORM && APEX_PLATFORM.isTauri ? "Windows app" : window.Capacitor ? "Android app" : "Web app";
    const st = window.ApexCloud ? ApexCloud.status() : null;
    const cloud = !st || !st.enabled ? "Not set up in this copy" : st.signedIn ? (st.linked ? "Signed in, syncing" : "Signed in, device not linked") : "Not signed in";
    const dl = h("dl");
    [["Version", "APEX " + (typeof APEX_APP_VERSION !== "undefined" ? APEX_APP_VERSION : "5.6")], ["Running as", where],
     ["Cloud", cloud], ["Your data", st && st.linked ? "On this device, synced to your account" : "On this device"]]
      .forEach(([k, v]) => dl.append(h("dt", "", k), h("dd", "", v)));
    card.appendChild(dl);
    return card;
  }
  const GROUPS = [
    ["account", "Account & sync", "Your account, Player ID, sync status and cloud backups."],
    ["appearance", "Appearance", "The clock, theme and the cosmetics you own. Synced to your account."],
    ["rewards", "Rewards", "Reward themes you own, and what unlocks the rest."],
    ["quotes", "Quotes", "The quotes shown on the Home screen."],
    ["alarm", "Alarm", "An alarm that only stops when you answer three maths questions."],
    ["data", "Data & backups", "Save everything on this device to a file, or restore from one."],
    ["about", "About", ""]
  ];
  let organizing = false;
  function organizeSettings() {
    const root = $("settingsRoot"); if (!root || organizing) return;
    organizing = true;
    try {
      const old = root.querySelector(".settings-shell");
      const loose = [...root.children].filter(el => el !== old);
      if (old) [...old.querySelectorAll(".settings-group > .card")].forEach(c => loose.push(c));
      const pick = id => { const i = loose.findIndex(el => el.id === id); return i >= 0 ? loose.splice(i, 1)[0] : null; };
      const content = {
        account: [pick("settingsAccount")],
        appearance: [pick("settingsClock"), pick("settingsTheme"), pick("settingsRewards")],
        rewards: [(pick("settingsRewardThemes"), rewardThemesCard())],
        quotes: [pick("settingsQuotes")],
        alarm: [pick("settingsAlarm")],
        data: [pick("settingsData")],
        about: [(pick("settingsAbout"), aboutCard())]
      };
      const notices = loose.filter(el => !el.classList.contains("card") && !el.classList.contains("settings-shell"));
      content.data.push(...loose.filter(el => el.classList.contains("card")));
      const shell = h("div", "settings-shell");
      const index = h("nav", "settings-index"); index.setAttribute("aria-label", "Settings sections");
      const groups = h("div", "settings-groups");
      GROUPS.forEach(([key, title, intro]) => {
        const cards = content[key].filter(Boolean);
        if (!cards.length) return;
        const g = h("section", "settings-group"); g.id = "set-" + key; g.setAttribute("aria-labelledby", "set-" + key + "-title");
        const t = h("h2", "", title); t.id = "set-" + key + "-title";
        g.appendChild(t); if (intro) g.appendChild(h("p", "", intro));
        cards.forEach(c => g.appendChild(c));
        groups.appendChild(g);
        index.appendChild(b(title, "settings-index-item", () => g.scrollIntoView({ behavior: "smooth", block: "start" })));
        /* A card whose heading only repeats its section's title loses that heading. */
        cards.forEach(c => { const h3 = c.querySelector(":scope > h3"); if (h3) h3.classList.toggle("is-redundant", h3.textContent.trim().toLowerCase() === title.toLowerCase()); });
      });
      shell.append(index, groups);
      root.replaceChildren(...notices, shell);
    } finally { organizing = false; }
  }
  function hookSettings() {
    const rs = window.renderSettings;
    if (typeof rs !== "function" || rs.__nav) return;
    const wrapped = function () { const r = rs.apply(this, arguments); try { organizeSettings(); } catch (e) { console.error("Settings layout:", e); } return r; };
    wrapped.__nav = true; window.renderSettings = wrapped;
  }

  wireNavToggle();
  hookSettings();
  wireSheet();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hookRouter); else hookRouter();
  window.ApexNav = { setCurrent, openSheet, closeSheet, organizeSettings, setSidebarCollapsed: setCollapsed, toggleSidebar: toggleNav };
})();
