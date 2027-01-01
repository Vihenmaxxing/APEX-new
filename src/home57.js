/* ==========================================
   APEX 5.7 — HOME: clock, pinned countdowns, daily targets, monthly targets
   5.8: the clock can be digital or analogue, with faces from the Apex Store;
   monthly targets are fully custom (targets58.js) and Task Control's
   "tasks ticked off" target kind is retired.

   Storage (all synced and in backups unless noted):
     apexClock           { format: "12"|"24", colour, ambience, style: "digital"|"analogue" (5.8) }
     apexDailyTargets    [ { id, title, kind, amount, subject, repeat: "daily"|"once",
                             date, remindAt: "HH:MM"|"", createdAt, updatedAt } ]
     apexTargetLog       [ { id: targetId|date, targetId, date, title, at } ]  a target ticked off by hand
     apexMonthlyTargets  [ { id: "YYYY-MM", totalHours, sessions, chapters,
                             subjects: { Physics: { hours, chapters } }, updatedAt } ]
     apexReminderLog     { "targetId|date": ISO time }   device only: which reminders were shown

   Targets that count something (study minutes, habits, workouts …) are measured
   from the real records every time they are drawn, so editing or deleting a
   record changes them at once. Plain targets are ticked off by hand.
   Pinned countdowns read the Special Days records themselves.
   ========================================== */
(() => {
  const D = window.ApexData;
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const read = (k, f) => (window.ApexStore ? ApexStore.read(k, f) : f);
  const write = (k, v) => (window.ApexStore ? ApexStore.write(k, v) : false);
  const rid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const nowIso = () => new Date().toISOString();
  const pad = n => String(n).padStart(2, "0");

  /* ==================================================================
     NOTIFICATIONS: the Windows app's own notifications, the browser's, or
     none. Never repeated: callers keep a log of what was shown.
     ================================================================== */
  const notify = {
    where() {
      const T = window.__TAURI__;
      if (T && (T.notification || (T.core && T.core.invoke))) return "windows";
      if (typeof Notification !== "undefined") return "browser";
      return "none";
    },
    async permission() {
      const T = window.__TAURI__;
      try {
        if (T && T.notification && T.notification.isPermissionGranted) return (await T.notification.isPermissionGranted()) ? "granted" : "default";
        if (T && T.core && T.core.invoke) return (await T.core.invoke("plugin:notification|is_permission_granted")) ? "granted" : "default";
      } catch (e) { return "unavailable"; }
      if (typeof Notification === "undefined") return "unavailable";
      return Notification.permission;
    },
    async request() {
      const T = window.__TAURI__;
      try {
        if (T && T.notification && T.notification.requestPermission) return await T.notification.requestPermission();
        if (T && T.core && T.core.invoke) return await T.core.invoke("plugin:notification|request_permission");
      } catch (e) { return "unavailable"; }
      if (typeof Notification === "undefined") return "unavailable";
      try { return await Notification.requestPermission(); } catch (e) { return "denied"; }
    },
    async send(title, body) {
      if ((await notify.permission()) !== "granted") return false;
      const T = window.__TAURI__;
      try {
        if (T && T.notification && T.notification.sendNotification) { T.notification.sendNotification({ title, body }); return true; }
        if (T && T.core && T.core.invoke) { await T.core.invoke("plugin:notification|notify", { options: { title, body } }); return true; }
        new Notification(title, { body, tag: "apex-" + title }); return true;
      } catch (e) { console.warn("APEX: notification not shown", e); return false; }
    }
  };

  /* ==================================================================
     1. CLOCK
     5.8: digital or analogue (apexClock.style, synced), each with faces
     from the Apex Store (cosmetics58.js: clockDigital / clockAnalogue).
     The 12/24-hour setting applies to the digital clock; the analogue
     dial shows AM or PM in 12-hour mode.
     ================================================================== */
  const CLOCK_KEY = "apexClock";
  const CLOCK_COLOURS = [["accent", "Theme accent"], ["#f2f5f9", "White"], ["#9fd3ff", "Ice"], ["#7ef0b4", "Mint"], ["#ffc66d", "Amber"], ["#ff8fa3", "Rose"]];
  const AMBIENCE = [["calm", "Calm"], ["glow", "Glow"], ["neon", "Neon"], ["minimal", "Minimal"]];
  const clockPrefs = () => { const c = read(CLOCK_KEY, null); const o = c && typeof c === "object" ? c : {};
    return { format: o.format === "24" ? "24" : "12", colour: CLOCK_COLOURS.some(x => x[0] === o.colour) ? o.colour : "accent",
             ambience: AMBIENCE.some(x => x[0] === o.ambience) ? o.ambience : "glow",
             style: o.style === "analogue" ? "analogue" : "digital" }; };
  const saveClock = p => write(CLOCK_KEY, { ...clockPrefs(), ...p, updatedAt: nowIso() });
  const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  /* "Wednesday, 23 December 2026" and "08:10:35 PM", in this device's own timezone. */
  function clockText(d, format) {
    const date = `${WD[d.getDay()]}, ${d.getDate()} ${MO[d.getMonth()]} ${d.getFullYear()}`;
    let hr = d.getHours(), suffix = "";
    if (format === "12") { suffix = hr >= 12 ? "PM" : "AM"; hr = hr % 12 || 12; }
    return { date, time: `${pad(hr)}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, suffix };
  }
  /* The face in use for a style: the equipped one, if owned. */
  function faceFor(style) {
    const e = window.ApexCosmetics ? ApexCosmetics.equipped() : {};
    return style === "analogue" ? (e.clockAnalogue || "classic") : (e.clockDigital || "standard");
  }

  /* ---- drawing: shared by the Home clock and the small previews ---- */
  const SVGNS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  /* Seven-segment digits (Segment digital face). */
  const SEG_ON = { "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg" };
  const SEG_PTS = { a: "3,1 15,1 13,3 5,3", b: "16,2 16,13 14,12 14,4", c: "16,15 16,26 14,24 14,16", d: "3,27 15,27 13,25 5,25",
                    e: "2,15 2,26 4,24 4,16", f: "2,2 2,13 4,12 4,4", g: "3,14 5,12.8 13,12.8 15,14 13,15.2 5,15.2" };
  function segmentSvg(textValue) {
    let x = 0; const parts = [];
    [...textValue].forEach(ch => {
      if (ch === ":") { parts.push({ x, ch }); x += 8; }
      else if (SEG_ON[ch]) { parts.push({ x, ch }); x += 20; }
    });
    const s = sv("svg", { viewBox: `0 0 ${Math.max(1, x - 2)} 28`, class: "seg-digits", "aria-hidden": "true" });
    parts.forEach(p => {
      const g = sv("g", { transform: `translate(${p.x} 0)` });
      if (p.ch === ":") { g.append(sv("rect", { x: 2, y: 8, width: 3, height: 3, class: "seg on" }), sv("rect", { x: 2, y: 17, width: 3, height: 3, class: "seg on" })); }
      else Object.entries(SEG_PTS).forEach(([k, pts]) => g.appendChild(sv("polygon", { points: pts, class: "seg" + (SEG_ON[p.ch].includes(k) ? " on" : "") })));
      s.appendChild(g);
    });
    return s;
  }
  const ROMAN = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];
  function dialSvg(face) {
    const s = sv("svg", { viewBox: "0 0 200 200", class: "apex-dial dial-" + face, "aria-hidden": "true" });
    s.appendChild(sv("circle", { cx: 100, cy: 100, r: 96, class: "dial-bg" }));
    for (let i = 0; i < 60; i++) {
      const major = i % 5 === 0;
      if (face === "minimal" && !major) continue;
      const r1 = major ? (face === "minimal" ? 80 : 82) : 88, r2 = 92;
      s.appendChild(sv("line", { x1: 100, y1: 100 - r2, x2: 100, y2: 100 - r1, transform: `rotate(${i * 6} 100 100)`, class: major ? "tick major" : "tick" }));
    }
    const numeral = (n, i, r) => {
      const a = i * 30 * Math.PI / 180;
      const t = sv("text", { x: (100 + r * Math.sin(a)).toFixed(1), y: (100 - r * Math.cos(a) + 6).toFixed(1), class: "dial-num", "text-anchor": "middle" });
      t.textContent = n; s.appendChild(t);
    };
    if (face === "classic") [[12, 0], [3, 3], [6, 6], [9, 9]].forEach(([n, i]) => numeral(n, i, 68));
    if (face === "roman") ROMAN.forEach((n, i) => numeral(n, i, 70));
    if (face === "chrono") {
      [[12, 0], [9, 9]].forEach(([n, i]) => numeral(n, i, 68));
      s.appendChild(sv("circle", { cx: 100, cy: 140, r: 19, class: "sub-bg" }));
      for (let i = 0; i < 12; i++) s.appendChild(sv("line", { x1: 100, y1: 123, x2: 100, y2: 126, transform: `rotate(${i * 30} 100 140)`, class: "tick sub" }));
      s.appendChild(sv("rect", { x: 132, y: 91, width: 26, height: 18, rx: 3, class: "date-win" }));
      const dt = sv("text", { x: 145, y: 104.5, class: "date-num", "text-anchor": "middle" }); dt.dataset.part = "date"; s.appendChild(dt);
      s.appendChild(sv("line", { x1: 100, y1: 143, x2: 100, y2: 124, class: "hand sec", "data-part": "subsec" }));
      s.appendChild(sv("circle", { cx: 100, cy: 140, r: 2, class: "cap" }));
    }
    const ampm = sv("text", { x: 100, y: face === "chrono" ? 66 : 132, class: "dial-ampm", "text-anchor": "middle" }); ampm.dataset.part = "ampm"; s.appendChild(ampm);
    s.appendChild(sv("line", { x1: 100, y1: 112, x2: 100, y2: 52, class: "hand hour", "data-part": "hour" }));
    s.appendChild(sv("line", { x1: 100, y1: 114, x2: 100, y2: 28, class: "hand min", "data-part": "min" }));
    if (face !== "chrono") s.appendChild(sv("line", { x1: 100, y1: 120, x2: 100, y2: 16, class: "hand sec", "data-part": "sec" }));
    s.appendChild(sv("circle", { cx: 100, cy: 100, r: 4.5, class: "cap" }));
    return s;
  }
  function setDial(svg, d, format) {
    const part = n => svg.querySelector(`[data-part="${n}"]`);
    const hr = (d.getHours() % 12 + d.getMinutes() / 60) * 30, mi = (d.getMinutes() + d.getSeconds() / 60) * 6, se = d.getSeconds() * 6;
    const set = (n, deg, cy = 100) => { const p = part(n); if (p) p.setAttribute("transform", `rotate(${deg.toFixed(2)} 100 ${cy})`); };
    set("hour", hr); set("min", mi); set("sec", se); set("subsec", se, 140);
    const dt = part("date"); if (dt) dt.textContent = String(d.getDate());
    const ap = part("ampm"); if (ap) ap.textContent = format === "12" ? (d.getHours() >= 12 ? "PM" : "AM") : "";
  }
  /* Builds a clock face into `host` and returns a function that updates it. */
  function mountFace(host, style, face, opts = {}) {
    host.replaceChildren();
    host.dataset.style = style; host.dataset.face = face;
    if (style === "analogue") {
      const dial = dialSvg(face); host.appendChild(dial);
      let date = null; if (opts.date) { date = h("span", "apex-clock-date"); host.appendChild(date); }
      return (d, format) => { setDial(dial, d, format); if (date) date.textContent = clockText(d, format).date; };
    }
    const line = h("span", "apex-clock-line");
    const time = h("span", "apex-clock-time"), suffix = h("span", "apex-clock-suffix");
    line.append(time, suffix); host.appendChild(line);
    let date = null; if (opts.date) { date = h("span", "apex-clock-date"); host.appendChild(date); }
    let last = "";
    return (d, format) => {
      const c = clockText(d, format);
      if (face === "segment") { if (c.time !== last) { time.replaceChildren(segmentSvg(c.time)); last = c.time; } time.setAttribute("aria-label", c.time); }
      else time.textContent = c.time;
      suffix.textContent = c.suffix; if (date) date.textContent = c.date;
    };
  }
  /* A small live sample of a face (Store cards, previews, Appearance). */
  const samples = new Set();
  function clockSample(style, face, large) {
    const box = h("span", "apex-clock-sample" + (large ? " is-large" : "")); box.setAttribute("role", "img");
    const names = window.ApexCosmetics ? ApexCosmetics.SLOTS[style === "analogue" ? "clockAnalogue" : "clockDigital"].items : {};
    box.setAttribute("aria-label", `${names[face] || face} clock face`);
    const upd = mountFace(box, style, face, {}); box._upd = upd; samples.add(box);
    upd(new Date(), clockPrefs().format);
    return box;
  }
  setInterval(() => { const d = new Date(), f = clockPrefs().format; samples.forEach(b => { if (!b.isConnected) { samples.delete(b); return; } try { b._upd(d, f); } catch (e) {} }); }, 1000);

  let clockTimer = null, updateMain = null;
  function buildClock() {
    const slot = $("watchSlot");
    let box = $("apexClock");
    if (!box) {
      box = h("div", "apex-clock"); box.id = "apexClock";
      if (slot && slot.parentNode) { slot.parentNode.insertBefore(box, slot); slot.hidden = true; slot.setAttribute("aria-hidden", "true"); }
      else return;
    }
    box.replaceChildren();
    const p = clockPrefs(), face = faceFor(p.style);
    const btn = h("button", "apex-clock-face"); btn.type = "button"; btn.id = "apexClockFace";
    updateMain = mountFace(btn, p.style, face, { date: true });
    /* Ids kept from 5.7 for the digital clock (other code and tests read them). */
    const t = btn.querySelector(".apex-clock-time"); if (t) t.id = "apexClockTime";
    const sfx = btn.querySelector(".apex-clock-suffix"); if (sfx) sfx.id = "apexClockSuffix";
    const dt = btn.querySelector(".apex-clock-date"); if (dt) dt.id = "apexClockDate";
    btn.addEventListener("click", () => {
      const q = clockPrefs();
      if (q.style === "digital") { saveClock({ format: q.format === "12" ? "24" : "12" }); applyClock(); tickClock(); }
      else customiseClock();
    });
    const gear = b("Customise", "secondary apex-clock-gear", customiseClock); gear.setAttribute("aria-label", "Customise the clock");
    box.append(btn, gear);
    applyClock(); tickClock();
  }
  function applyClock() {
    const box = $("apexClock"); if (!box) return;
    const p = clockPrefs();
    /* Style or face changed (here, on another device, or in the Store): rebuild. */
    const btn = $("apexClockFace");
    if (btn && (btn.dataset.style !== p.style || btn.dataset.face !== faceFor(p.style))) { buildClock(); return; }
    box.dataset.ambience = p.ambience; box.dataset.format = p.format; box.dataset.style = p.style;
    box.style.setProperty("--clock-colour", p.colour === "accent" ? "var(--red, #ef3340)" : p.colour);
    if (btn) {
      btn.title = p.style === "digital" ? "Click to switch between 12-hour and 24-hour time" : "Click to customise the clock";
      btn.setAttribute("aria-label", p.style === "digital" ? `Current time, ${p.format}-hour. Click to switch to ${p.format === "12" ? "24" : "12"}-hour.` : "Analogue clock. Click to customise.");
    }
  }
  function tickClock() {
    clearTimeout(clockTimer);
    if (!updateMain || !$("apexClockFace")) return;
    const now = new Date(), p = clockPrefs();
    updateMain(now, p.format);
    const t = $("apexClockTime"); if (t) t.setAttribute("datetime", now.toISOString());
    /* The analogue clock's spoken label is refreshed once a minute. */
    const btn = $("apexClockFace");
    if (btn && p.style === "analogue" && (now.getSeconds() === 0 || !btn.dataset.spoken)) {
      const c = clockText(now, "12"); btn.dataset.spoken = "1";
      btn.setAttribute("aria-label", `Analogue clock showing ${c.time.slice(0, 5)} ${c.suffix}, ${c.date}. Click to customise.`);
    }
    clockTimer = setTimeout(tickClock, 1000 - now.getMilliseconds() + 5);   // on the second
  }
  function faceOptions(style) {
    const C = window.ApexCosmetics; if (!C) return [];
    const slot = style === "analogue" ? "clockAnalogue" : "clockDigital";
    return Object.entries(C.SLOTS[slot].items).filter(([id]) => C.owns(slot, id)).map(([value, label]) => ({ value, label }));
  }
  /* Style changes apply at once, everywhere the clock is shown. */
  function setClockStyle(style) {
    saveClock({ style: style === "analogue" ? "analogue" : "digital" });
    applyClock(); tickClock();
    try { window.dispatchEvent(new CustomEvent("apex:clock", { detail: clockPrefs() })); } catch (e) {}
  }
  async function customiseClock() {
    const p = clockPrefs();
    const v = await ApexDialog.form({ title: "Customise the clock",
      message: "Digital or analogue, and its face. More faces are in the Apex Store. Click the digital clock itself to switch between 12-hour and 24-hour time.",
      fields: [{ name: "style", label: "Clock", type: "select", value: p.style, options: [{ value: "digital", label: "Digital" }, { value: "analogue", label: "Analogue" }] },
               { name: "digitalFace", label: "Digital face", type: "select", value: faceFor("digital"), options: faceOptions("digital") },
               { name: "analogueFace", label: "Analogue face", type: "select", value: faceFor("analogue"), options: faceOptions("analogue") },
               { name: "colour", label: "Colour", type: "select", value: p.colour, options: CLOCK_COLOURS.map(([value, label]) => ({ value, label })) },
               { name: "ambience", label: "Ambience", type: "select", value: p.ambience, options: AMBIENCE.map(([value, label]) => ({ value, label })) },
               { name: "format", label: "Time format", type: "select", value: p.format, options: [{ value: "12", label: "12-hour (08:10:35 PM)" }, { value: "24", label: "24-hour (20:10:35)" }] }] });
    if (!v) return;
    if (window.ApexCosmetics) { ApexCosmetics.equip("clockDigital", v.digitalFace); ApexCosmetics.equip("clockAnalogue", v.analogueFace); }
    saveClock({ format: v.format, colour: v.colour, ambience: v.ambience, style: v.style }); applyClock(); tickClock();
    try { window.dispatchEvent(new CustomEvent("apex:clock", { detail: clockPrefs() })); } catch (e) {}
    ApexDialog.notify("Clock updated.", "ok");
  }
  /* Settings → Appearance: the clock preference. */
  function clockSettingsCard() {
    const p = clockPrefs();
    const card = h("div", "card settings-section"); card.id = "settingsClock";
    card.appendChild(h("h3", "", "Clock"));
    card.appendChild(h("p", "muted-small", "How the Home clock looks. Synced to your account."));
    const row = h("div", "theme-options"); row.setAttribute("role", "radiogroup"); row.setAttribute("aria-label", "Clock appearance");
    [["digital", "Digital"], ["analogue", "Analogue"]].forEach(([v, l]) => {
      const o = h("button", "theme-option"); o.type = "button"; o.setAttribute("role", "radio"); o.setAttribute("aria-checked", String(p.style === v)); o.dataset.clockStyle = v;
      o.appendChild(clockSample(v, faceFor(v), false)); o.appendChild(document.createTextNode(" " + l));
      o.addEventListener("click", () => { setClockStyle(v); const c = clockSettingsCard(); card.replaceWith(c); });
      row.appendChild(o);
    });
    card.appendChild(row);
    const acts = h("div", "settings-actions"); acts.appendChild(b("Faces, colour and format", "secondary", customiseClock));
    card.appendChild(acts);
    return card;
  }
  (function hookSettings() {
    const add = () => {
      const rs = window.renderSettings;
      if (typeof rs !== "function" || rs.__clock) return;
      const wrapped = function () {
        const r = rs.apply(this, arguments);
        try {
          const root = $("settingsRoot");
          if (root) { const old = $("settingsClock"); if (old) old.remove(); root.appendChild(clockSettingsCard()); if (window.ApexNav) ApexNav.organizeSettings(); }
        } catch (e) { console.error("APEX clock settings", e); }
        return r;
      };
      Object.keys(rs).forEach(k => { wrapped[k] = rs[k]; });
      wrapped.__clock = true; window.renderSettings = wrapped;
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add();
  })();
  window.addEventListener("apex:cosmetics", () => { applyClock(); });

  /* ==================================================================
     2. PINNED SPECIAL DAYS
     ================================================================== */
  function renderPinned() {
    const box = $("homePinned"); if (!box) return;
    const SD = window.ApexSpecialDays;
    box.replaceChildren();
    const list = SD && SD.pinned ? SD.pinned().slice(0, 3) : [];
    box.hidden = !list.length;
    if (!list.length) return;
    const today = D.today();
    list.forEach(item => {
      /* nextOccurrence gives { y, m, d } (a one-off day keeps its own date). */
      const next = SD.nextOccurrence(item, today);
      const nextKey = next ? `${next.y}-${pad(next.m)}-${pad(next.d)}` : null;
      const raw = nextKey ? SD.daysUntil(item, today) : null;
      const passed = raw === null || raw < 0, days = passed ? null : raw;
      const card = h("button", "pin-card" + (days === 0 ? " is-today" : "") + (passed ? " is-passed" : ""));
      card.type = "button"; card.style.setProperty("--pin", item.pinColor || "#3678ff");
      card.title = "Open Special Days";
      card.addEventListener("click", () => apexOpenPage("specialdays"));
      const count = h("span", "pin-count");
      if (passed) count.textContent = "Passed";
      else if (days === 0) count.textContent = "Today";
      else if (days === 1) count.textContent = "Tomorrow";
      else { count.append(h("strong", "", String(days)), h("small", "", " days")); }
      const when = passed ? `Was on ${prettyKey(item.date)}` : prettyKey(nextKey);
      card.append(count, h("span", "pin-title", item.title), h("span", "pin-date", when));
      card.setAttribute("aria-label", `${item.title}: ${passed ? "passed" : days === 0 ? "today" : days === 1 ? "tomorrow" : days + " days to go"}, ${when}`);
      box.appendChild(card);
    });
  }
  const prettyKey = k => { const d = D.parse(k); return d ? `${d.getDate()} ${MO[d.getMonth()].slice(0, 3)} ${d.getFullYear()}` : k; };

  /* ==================================================================
     3. DAILY TARGETS
     ================================================================== */
  const T_KEY = "apexDailyTargets", L_KEY = "apexTargetLog", R_KEY = "apexReminderLog";
  const KINDS = {
    manual:          { label: "Tick off by hand",               unit: "",      amount: false },
    study_minutes:   { label: "Study minutes (any subject)",    unit: "min",   amount: true },
    subject_minutes: { label: "Study minutes in one subject",   unit: "min",   amount: true, subject: true },
    study_sessions:  { label: "Study sessions",                 unit: "",      amount: true },
    chapters:        { label: "Chapters finished",              unit: "",      amount: true },
    habits_done:     { label: "Habit check-ins",                unit: "",      amount: true },
    workout:         { label: "Workouts logged",                unit: "",      amount: true },
    tests_logged:    { label: "Tests recorded",                 unit: "",      amount: true }
  };
  /* 5.8: a "tasks ticked off" target (Task Control is removed) becomes a
     target you tick off by hand, keeping its title and history. */
  const loadTargets = () => (Array.isArray(read(T_KEY, [])) ? read(T_KEY, []) : [])
    .map(t => (t && t.kind === "tasks_done" ? { ...t, kind: "manual", amount: null } : t))
    .filter(t => t && t.id && t.title && KINDS[t.kind]);
  const loadLog = () => (Array.isArray(read(L_KEY, [])) ? read(L_KEY, []) : []).filter(l => l && l.targetId && D.DATE.test(l.date || ""));
  const createdDay = t => (t.createdAt ? D.keyOf(new Date(t.createdAt)) : "2000-01-01");
  /* Targets that apply on a given day. */
  const targetsOn = (k, list = loadTargets()) => list.filter(t => t.repeat === "once" ? t.date === k : createdDay(t) <= k);

  /* What a target has reached on day k, from the real records. */
  function measure(t, k) {
    const st = () => D.study().filter(r => r.date === k && !r.isTest);
    switch (t.kind) {
      case "study_minutes": return st().reduce((s, r) => s + r.minutes, 0);
      case "subject_minutes": return st().filter(r => D.norm(r.subject) === D.norm(t.subject)).reduce((s, r) => s + r.minutes, 0);
      case "study_sessions": return st().length;
      case "chapters": return D.chapters().filter(c => c.date === k).length;
      case "habits_done": return D.habitLogs().filter(l => l.date === k && l.completed).length;
      case "workout": return D.fitness().filter(r => r.date === k && r.kind !== "rest").length;
      case "tests_logged": return D.tests().filter(x => x.date === k).length;
      default: return 0;
    }
  }
  function statusOf(t, k, log = loadLog()) {
    const ticked = log.some(l => l.targetId === t.id && l.date === k);
    if (t.kind === "manual") return { done: ticked, value: ticked ? 1 : 0, target: 1, ticked };
    const value = measure(t, k), target = Math.max(1, Number(t.amount) || 1);
    return { done: ticked || value >= target, value, target, ticked };
  }
  function setTicked(t, k, on) {
    const log = loadLog(), id = `${t.id}|${k}`, i = log.findIndex(l => l.id === id);
    if (on && i < 0) log.push({ id, targetId: t.id, date: k, title: t.title, at: nowIso() });
    if (!on && i >= 0) log.splice(i, 1);
    return write(L_KEY, log);
  }
  function describeTarget(t) {
    const k = KINDS[t.kind];
    const bits = [];
    if (k.amount) bits.push(`${k.label}: ${t.amount}${k.unit ? " " + k.unit : ""}${t.subject ? " · " + t.subject : ""}`);
    else bits.push("Ticked off by hand");
    bits.push(t.repeat === "once" ? `Only on ${prettyKey(t.date)}` : "Every day");
    if (t.remindAt) bits.push(`Reminder ${t.remindAt}`);
    return bits.join(" · ");
  }

  async function editTarget(existing) {
    const t = existing || {};
    const subjects = D.subjectList();
    const v = await ApexDialog.form({
      title: existing ? "Edit daily target" : "New daily target",
      record: existing ? { label: existing.title, lines: [describeTarget(existing)] } : null,
      fields: [
        { name: "title", label: "Target", value: t.title || "", required: true, maxlength: 80, placeholder: "e.g. 3 hours of study" },
        { name: "kind", label: "How it is completed", type: "select", value: t.kind || "manual", options: Object.entries(KINDS).map(([value, k]) => ({ value, label: k.label })) },
        { name: "amount", label: "Amount (for counted targets)", type: "number", value: t.amount || "", min: 1, max: 1440, step: 1 },
        { name: "subject", label: "Subject (for one subject)", type: "select", value: t.subject || subjects[0] || "", options: subjects },
        { name: "repeat", label: "Repeats", type: "select", value: t.repeat || "daily", options: [{ value: "daily", label: "Every day" }, { value: "once", label: "Today only" }] },
        { name: "remindAt", label: "Reminder time", type: "time", value: t.remindAt || "" }
      ],
      validate: v => {
        if (KINDS[v.kind].amount && !(Number(v.amount) >= 1)) return "Enter how many (1 or more) for a counted target.";
        if (v.remindAt && !/^\d{2}:\d{2}$/.test(v.remindAt)) return "Enter the reminder as a time, or leave it empty.";
        return null;
      }
    });
    if (!v) return;
    const list = loadTargets(), now = nowIso();
    const next = { id: t.id || rid("tg-"), title: v.title, kind: v.kind, amount: KINDS[v.kind].amount ? Math.round(Number(v.amount)) : null,
                   subject: KINDS[v.kind].subject ? v.subject : "", repeat: v.repeat, date: v.repeat === "once" ? (t.date && existing ? t.date : D.today()) : "",
                   remindAt: v.remindAt || "", createdAt: t.createdAt || now, updatedAt: now };
    const i = list.findIndex(x => x.id === next.id);
    if (i >= 0) list[i] = next; else list.push(next);
    if (!write(T_KEY, list)) { ApexDialog.notify("Could not save the target. Nothing was changed.", "bad"); return; }
    /* A changed reminder time may ring again today. */
    if (existing && existing.remindAt !== next.remindAt) { const r = read(R_KEY, {}) || {}; delete r[`${next.id}|${D.today()}`]; write(R_KEY, r); }
    ApexDialog.notify(existing ? "Target updated." : "Target added.", "ok");
    renderTargets(); checkReminders();
  }
  async function removeTarget(t) {
    const ok = await ApexDialog.confirm({ title: "Remove this target?", danger: true, confirmLabel: "Remove target",
      message: "It stops appearing from today. Days already ticked off stay in your history.", record: { label: t.title, lines: [describeTarget(t)] } });
    if (!ok) return;
    const list = loadTargets().filter(x => x.id !== t.id);
    if (!write(T_KEY, list)) { ApexDialog.notify("Could not remove it. Nothing was changed.", "bad"); return; }
    ApexDialog.notify("Target removed.", "ok"); renderTargets();
  }

  function renderTargets() {
    const box = $("homeTargets"); if (!box) return;
    const k = D.today(), log = loadLog(), list = targetsOn(k);
    const rows = list.map(t => ({ t, s: statusOf(t, k, log) }));
    const done = rows.filter(r => r.s.done).length;
    box.replaceChildren();
    const head = h("div", "ht-head");
    const title = h("div"); title.append(h("h3", "", "Daily targets"), h("p", "muted-small", list.length ? `${done} of ${list.length} done today · ${list.length - done} remaining` : "Set what today should include. Counted targets fill in from your records."));
    head.append(title, b("Add target", "secondary", () => editTarget(null)));
    box.appendChild(head);
    if (list.length) {
      const bar = h("div", "ht-bar"), fill = h("i"); fill.style.width = (done / list.length * 100) + "%"; bar.appendChild(fill);
      bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", String(list.length)); bar.setAttribute("aria-valuenow", String(done));
      bar.setAttribute("aria-label", "Daily targets completed"); box.appendChild(bar);
    }
    /* In-app reminders: targets whose time has come and are still open. */
    const nowHM = `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;
    const due = rows.filter(r => !r.s.done && r.t.remindAt && r.t.remindAt <= nowHM);
    if (due.length) {
      const note = h("div", "ht-due"); note.setAttribute("role", "status");
      note.append(h("strong", "", due.length === 1 ? "Reminder" : `${due.length} reminders`), h("span", "", due.map(r => `${r.t.title} (${r.t.remindAt})`).join(" · ")));
      box.appendChild(note);
    }
    const ul = h("ul", "ht-list");
    rows.sort((a, z) => (a.s.done - z.s.done) || String(a.t.remindAt || "99").localeCompare(String(z.t.remindAt || "99")));
    rows.forEach(({ t, s }) => {
      const li = h("li", "ht-item" + (s.done ? " is-done" : ""));
      const tick = h("input"); tick.type = "checkbox"; tick.checked = s.done; tick.id = "ht-" + t.id;
      tick.setAttribute("aria-label", `Mark “${t.title}” as ${s.done ? "not done" : "done"}`);
      /* A counted target that is complete by its records cannot be unticked. */
      tick.disabled = s.done && !s.ticked && t.kind !== "manual";
      tick.addEventListener("change", () => { setTicked(t, k, tick.checked); renderTargets(); if (tick.checked) ApexDialog.notify(`Done: ${t.title}`, "ok"); });
      const body = h("label", "ht-body"); body.htmlFor = tick.id;
      body.appendChild(h("strong", "", t.title));
      const k_ = KINDS[t.kind];
      const meta = t.kind === "manual" ? (t.remindAt ? `Reminder ${t.remindAt}` : "Tick it off when it is done")
        : `${Math.min(s.value, s.target)} / ${s.target}${k_.unit ? " " + k_.unit : ""}${t.subject ? " · " + t.subject : ""}${s.ticked && s.value < s.target ? " · ticked by hand" : ""}${t.remindAt ? " · reminder " + t.remindAt : ""}`;
      body.appendChild(h("small", "", meta));
      if (t.kind !== "manual") { const pb = h("span", "ht-mini"), f = h("i"); f.style.width = Math.min(100, s.value / s.target * 100) + "%"; pb.appendChild(f); body.appendChild(pb); }
      const acts = h("div", "ht-actions");
      acts.append(b("Edit", "secondary", () => editTarget(t)), b("Remove", "record-delete", () => removeTarget(t)));
      li.append(tick, body, acts); ul.appendChild(li);
    });
    if (list.length) box.appendChild(ul);
    /* The last seven days, for repeating targets. */
    const week = []; for (let i = 6; i >= 0; i--) week.push(D.addDays(k, -i));
    const anyHistory = week.some(d => targetsOn(d).length);
    if (anyHistory) {
      const strip = h("div", "ht-week"); strip.setAttribute("aria-label", "Daily targets, last seven days");
      week.forEach(d => {
        const on = targetsOn(d), n = on.filter(t => statusOf(t, d, log).done).length;
        const cell = h("span", "ht-day" + (!on.length ? " none" : n === on.length ? " full" : n ? " part" : " miss"));
        cell.append(h("b", "", WD[D.parse(d).getDay()].slice(0, 1)), h("small", "", on.length ? `${n}/${on.length}` : "–"));
        cell.title = `${prettyKey(d)}: ${on.length ? `${n} of ${on.length} targets done` : "no targets"}`;
        strip.appendChild(cell);
      });
      box.appendChild(strip);
    }
    if (list.some(t => t.remindAt)) {
      const p = h("p", "muted-small ht-notify"); p.id = "htNotify"; box.appendChild(p); describeNotifications(p);
    }
  }
  async function describeNotifications(p) {
    const where = notify.where(), perm = await notify.permission();
    p.replaceChildren();
    if (where === "none" || perm === "unavailable") { p.textContent = "Reminders show here in APEX. This device cannot show system notifications."; return; }
    if (perm === "granted") { p.textContent = where === "windows" ? "Reminders also appear as Windows notifications, while APEX runs (it keeps running in the system tray when you close the window)." : "Reminders also appear as notifications while APEX is open."; return; }
    p.append(h("span", "", "Reminders show here in APEX. "), b(where === "windows" ? "Allow Windows notifications" : "Allow notifications", "secondary", async () => { await notify.request(); describeNotifications(p); }));
  }

  /* Once per target per day: when its time comes (or, if APEX was closed
     then, the first time it runs later that day, up to 6 hours late). */
  function checkReminders() {
    const k = D.today(), now = new Date(), nowHM = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const shown = read(R_KEY, {}) || {}, log = loadLog();
    let changed = false;
    targetsOn(k).forEach(t => {
      if (!t.remindAt || t.remindAt > nowHM) return;
      const key = `${t.id}|${k}`;
      if (shown[key]) return;
      const [hh, mm] = t.remindAt.split(":").map(Number);
      const late = (now - new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm)) / 60000;
      shown[key] = nowIso(); changed = true;                     // decided once, shown or not
      if (statusOf(t, k, log).done || late > 360) return;
      const body = t.kind === "manual" ? "Still to do today." : `So far ${Math.min(statusOf(t, k, log).value, t.amount)} of ${t.amount}${KINDS[t.kind].unit ? " " + KINDS[t.kind].unit : ""}.`;
      try { if (typeof toast === "function") toast(`Target: ${t.title}`, body, "study"); else ApexDialog.notify(`Target: ${t.title}. ${body}`); } catch (e) {}
      notify.send(`APEX target: ${t.title}`, body);
    });
    if (changed) {
      /* Keep two weeks of the log. */
      const cutoff = D.addDays(k, -14);
      Object.keys(shown).forEach(x => { if (x.split("|").pop() < cutoff) delete shown[x]; });
      write(R_KEY, shown);
      renderTargets();
    }
  }

  /* ==================================================================
     4. MONTHLY TARGETS
     5.8: custom targets (targets58.js). This card shows the current month;
     the Monthly targets page has every month and every target. Your 5.7
     monthly study targets are carried over into it once.
     ================================================================== */
  function renderMonthly() { if (window.ApexTargets) ApexTargets.renderHome(); }
  /* Kept for anything that still asks for 5.7's study totals of a month. */
  function monthActuals(m) {
    const st = D.study().filter(r => D.monthOf(r.date) === m && !r.isTest);
    const ch = D.chapters().filter(c => D.monthOf(c.date) === m);
    return { minutes: st.reduce((s, r) => s + r.minutes, 0), sessions: st.length, chapters: ch.length };
  }

  /* ==================================================================
     LAYOUT AND REFRESH
     ================================================================== */
  function build() {
    const home = $("homePage"); if (!home) return;
    buildClock();
    if (!$("homeDash")) {
      const dash = h("div", "home-dash"); dash.id = "homeDash";
      const pinned = h("div", "pin-row"); pinned.id = "homePinned"; pinned.setAttribute("aria-label", "Pinned countdowns");
      const targets = h("section", "card ht-card"); targets.id = "homeTargets"; targets.setAttribute("aria-label", "Daily targets");
      const monthly = h("section", "card hm-card"); monthly.id = "homeMonthly"; monthly.setAttribute("aria-label", "Monthly targets");
      dash.append(pinned, targets, monthly);
      const strip = $("xpHomeStrip");
      if (strip && strip.parentNode === home) home.insertBefore(dash, strip); else home.appendChild(dash);
    }
    renderAll();
  }
  function renderAll() {
    const safe = (n, f) => { try { f(); } catch (e) { console.error("APEX home: " + n, e); } };
    safe("pinned", renderPinned); safe("targets", renderTargets); safe("monthly", renderMonthly);
  }
  let lastDay = D.today();
  setInterval(() => {
    const k = D.today();
    if (k !== lastDay) { lastDay = k; renderAll(); }
    try { checkReminders(); } catch (e) { console.error(e); }
  }, 20 * 1000);
  /* Records change elsewhere: redraw when Home is opened, after a sync, and
     when this device saves study records (they live in IndexedDB). */
  (window.APEX_PAGE_HOOKS = window.APEX_PAGE_HOOKS || []).push(name => { if (name === "home") renderAll(); });
  window.addEventListener("apex:synced", () => { applyClock(); renderAll(); });
  window.addEventListener("apex:specialdays-changed", renderPinned);
  ["saveStudyRecord", "removeStudyRecord", "updateStudyRecord"].forEach(name => {
    const original = window[name]; if (typeof original !== "function") return;
    window[name] = async function () { const r = await original.apply(this, arguments); try { renderAll(); } catch (e) {} return r; };
  });

  window.ApexHome = { renderAll, renderPinned, renderTargets, renderMonthly, checkReminders, notify, clockText, measure, statusOf, targetsOn, monthActuals,
                      clockPrefs, setClockStyle, clockSample, customiseClock, faceFor,
                      _editTarget: editTarget, KINDS };
  const start = () => { build(); checkReminders(); };
  if (window.ApexBoot) ApexBoot.step("home-57", () => { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start(); });
  else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
