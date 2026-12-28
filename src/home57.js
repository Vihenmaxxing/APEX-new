/* ==========================================
   APEX 5.7 — HOME: clock, pinned countdowns, daily targets, monthly targets

   Storage (all synced and in backups unless noted):
     apexClock           { format: "12"|"24", colour, ambience }
     apexDailyTargets    [ { id, title, kind, amount, subject, repeat: "daily"|"once",
                             date, remindAt: "HH:MM"|"", createdAt, updatedAt } ]
     apexTargetLog       [ { id: targetId|date, targetId, date, title, at } ]  a target ticked off by hand
     apexMonthlyTargets  [ { id: "YYYY-MM", totalHours, sessions, chapters,
                             subjects: { Physics: { hours, chapters } }, updatedAt } ]
     apexReminderLog     { "targetId|date": ISO time }   device only: which reminders were shown

   Targets that count something (study minutes, tasks, habits …) are measured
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
     ================================================================== */
  const CLOCK_KEY = "apexClock";
  const CLOCK_COLOURS = [["accent", "Theme accent"], ["#f2f5f9", "White"], ["#9fd3ff", "Ice"], ["#7ef0b4", "Mint"], ["#ffc66d", "Amber"], ["#ff8fa3", "Rose"]];
  const AMBIENCE = [["calm", "Calm"], ["glow", "Glow"], ["neon", "Neon"], ["minimal", "Minimal"]];
  const clockPrefs = () => { const c = read(CLOCK_KEY, null); const o = c && typeof c === "object" ? c : {};
    return { format: o.format === "24" ? "24" : "12", colour: CLOCK_COLOURS.some(x => x[0] === o.colour) ? o.colour : "accent",
             ambience: AMBIENCE.some(x => x[0] === o.ambience) ? o.ambience : "glow" }; };
  const saveClock = p => write(CLOCK_KEY, { ...p, updatedAt: nowIso() });
  const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  /* "Wednesday, 23 December 2026" and "08:10:35 PM", in this device's own timezone. */
  function clockText(d, format) {
    const date = `${WD[d.getDay()]}, ${d.getDate()} ${MO[d.getMonth()]} ${d.getFullYear()}`;
    let hr = d.getHours(), suffix = "";
    if (format === "12") { suffix = hr >= 12 ? "PM" : "AM"; hr = hr % 12 || 12; }
    return { date, time: `${pad(hr)}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, suffix };
  }
  let clockTimer = null;
  function buildClock() {
    const slot = $("watchSlot");
    let box = $("apexClock");
    if (!box) {
      box = h("div", "apex-clock"); box.id = "apexClock";
      if (slot && slot.parentNode) { slot.parentNode.insertBefore(box, slot); slot.hidden = true; slot.setAttribute("aria-hidden", "true"); }
      else return;
    }
    box.replaceChildren();
    const face = h("button", "apex-clock-face"); face.type = "button"; face.id = "apexClockFace";
    face.title = "Click to switch between 12-hour and 24-hour time";
    const time = h("span", "apex-clock-time"); time.id = "apexClockTime";
    const suffix = h("span", "apex-clock-suffix"); suffix.id = "apexClockSuffix";
    const date = h("span", "apex-clock-date"); date.id = "apexClockDate";
    const line = h("span", "apex-clock-line"); line.append(time, suffix);
    face.append(line, date);
    face.addEventListener("click", () => { const p = clockPrefs(); p.format = p.format === "12" ? "24" : "12"; saveClock(p); applyClock(); tickClock(); });
    const gear = b("Customise", "secondary apex-clock-gear", customiseClock); gear.setAttribute("aria-label", "Customise the clock");
    box.append(face, gear);
    applyClock(); tickClock();
  }
  function applyClock() {
    const box = $("apexClock"); if (!box) return;
    const p = clockPrefs();
    box.dataset.ambience = p.ambience; box.dataset.format = p.format;
    box.style.setProperty("--clock-colour", p.colour === "accent" ? "var(--red, #ef3340)" : p.colour);
    const face = $("apexClockFace"); if (face) face.setAttribute("aria-label", `Current time, ${p.format}-hour. Click to switch to ${p.format === "12" ? "24" : "12"}-hour.`);
  }
  function tickClock() {
    clearTimeout(clockTimer);
    const t = $("apexClockTime"); if (!t) return;
    const now = new Date(), p = clockPrefs(), c = clockText(now, p.format);
    t.textContent = c.time; $("apexClockSuffix").textContent = c.suffix; $("apexClockDate").textContent = c.date;
    t.setAttribute("datetime", now.toISOString());
    clockTimer = setTimeout(tickClock, 1000 - now.getMilliseconds() + 5);   // on the second
  }
  async function customiseClock() {
    const p = clockPrefs();
    const v = await ApexDialog.form({ title: "Customise the clock",
      message: "Click the clock itself to switch between 12-hour and 24-hour time.",
      fields: [{ name: "colour", label: "Colour", type: "select", value: p.colour, options: CLOCK_COLOURS.map(([value, label]) => ({ value, label })) },
               { name: "ambience", label: "Ambience", type: "select", value: p.ambience, options: AMBIENCE.map(([value, label]) => ({ value, label })) },
               { name: "format", label: "Time format", type: "select", value: p.format, options: [{ value: "12", label: "12-hour (08:10:35 PM)" }, { value: "24", label: "24-hour (20:10:35)" }] }] });
    if (!v) return;
    saveClock({ format: v.format, colour: v.colour, ambience: v.ambience }); applyClock(); tickClock();
    ApexDialog.notify("Clock updated.", "ok");
  }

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
    tasks_done:      { label: "Tasks ticked off",               unit: "",      amount: true },
    habits_done:     { label: "Habit check-ins",                unit: "",      amount: true },
    workout:         { label: "Workouts logged",                unit: "",      amount: true },
    tests_logged:    { label: "Tests recorded",                 unit: "",      amount: true }
  };
  const loadTargets = () => (Array.isArray(read(T_KEY, [])) ? read(T_KEY, []) : []).filter(t => t && t.id && t.title && KINDS[t.kind]);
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
      case "tasks_done": return D.tasks().filter(x => x.completed && x.doneDay === k).length;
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
     4. MONTHLY STUDY TARGETS
     ================================================================== */
  const M_KEY = "apexMonthlyTargets";
  let shownMonth = null;
  const loadMonths = () => (Array.isArray(read(M_KEY, [])) ? read(M_KEY, []) : []).filter(m => m && /^\d{4}-\d{2}$/.test(m.id || ""));
  const monthName = m => { const [y, mo] = m.split("-").map(Number); return `${MO[mo - 1]} ${y}`; };
  const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  function monthActuals(m) {
    const st = D.study().filter(r => D.monthOf(r.date) === m && !r.isTest);
    const ch = D.chapters().filter(c => D.monthOf(c.date) === m);
    const subjects = {};
    st.forEach(r => { const s = subjects[r.subject] = subjects[r.subject] || { minutes: 0, chapters: 0 }; s.minutes += r.minutes; });
    ch.forEach(c => { const s = subjects[c.subject] = subjects[c.subject] || { minutes: 0, chapters: 0 }; s.chapters++; });
    return { minutes: st.reduce((s, r) => s + r.minutes, 0), sessions: st.length, chapters: ch.length, subjects };
  }
  async function editMonth(m) {
    const cur = loadMonths().find(x => x.id === m) || {};
    const subjects = D.subjectList();
    const fields = [
      { name: "totalHours", label: "Total study hours", type: "number", value: cur.totalHours || "", min: 0, max: 744, step: 0.5 },
      { name: "sessions", label: "Study sessions", type: "number", value: cur.sessions || "", min: 0, max: 2000, step: 1 },
      { name: "chapters", label: "Chapters finished", type: "number", value: cur.chapters || "", min: 0, max: 500, step: 1 }
    ];
    subjects.forEach((s, i) => {
      const x = (cur.subjects || {})[s] || {};
      fields.push({ name: `h${i}`, label: `${s}: hours`, type: "number", value: x.hours || "", min: 0, max: 744, step: 0.5 },
                  { name: `c${i}`, label: `${s}: chapters`, type: "number", value: x.chapters || "", min: 0, max: 200, step: 1 });
    });
    const v = await ApexDialog.form({ title: `Targets for ${monthName(m)}`, message: "Leave a box empty for no target. Progress is counted from your Study Logs.", fields });
    if (!v) return;
    const pos = x => (x === "" || x === null || x === undefined || !(Number(x) > 0) ? null : Number(x));
    const rec = { id: m, totalHours: pos(v.totalHours), sessions: pos(v.sessions), chapters: pos(v.chapters), subjects: {}, createdAt: cur.createdAt || nowIso(), updatedAt: nowIso() };
    subjects.forEach((s, i) => { const hh = pos(v[`h${i}`]), cc = pos(v[`c${i}`]); if (hh || cc) rec.subjects[s] = { hours: hh, chapters: cc }; });
    const list = loadMonths().filter(x => x.id !== m); list.push(rec);
    if (!write(M_KEY, list)) { ApexDialog.notify("Could not save the targets. Nothing was changed.", "bad"); return; }
    ApexDialog.notify(`Targets for ${monthName(m)} saved.`, "ok"); renderMonthly();
  }
  function renderMonthly() {
    const box = $("homeMonthly"); if (!box) return;
    const current = D.monthOf(D.today());
    if (!shownMonth || shownMonth > current) shownMonth = current;
    const m = shownMonth, tg = loadMonths().find(x => x.id === m) || null, a = monthActuals(m);
    box.replaceChildren();
    const head = h("div", "ht-head");
    const left = h("div"); left.append(h("h3", "", "Monthly study targets"), h("p", "muted-small", m === current ? `${monthName(m)} · day ${new Date().getDate()} of ${D.monthDays(m)}` : `${monthName(m)} · finished month`));
    const nav = h("div", "hm-nav");
    const prev = b("‹", "secondary", () => { shownMonth = shiftMonth(m, -1); renderMonthly(); }); prev.setAttribute("aria-label", "Previous month");
    const next = b("›", "secondary", () => { shownMonth = shiftMonth(m, 1); renderMonthly(); }); next.setAttribute("aria-label", "Next month"); next.disabled = m >= current;
    nav.append(prev, next, b(tg ? "Edit targets" : "Set targets", "", () => editMonth(m)));
    head.append(left, nav); box.appendChild(head);
    const rows = [];
    const row = (label, actual, target, fmtV) => rows.push({ label, actual, target, fmtV });
    const hrs = v => `${(Math.round(v / 6) / 10).toLocaleString("en-IN")} h`;
    row("Total study hours", a.minutes, tg && tg.totalHours ? tg.totalHours * 60 : null, hrs);
    row("Study sessions", a.sessions, tg && tg.sessions, v => String(v));
    row("Chapters finished", a.chapters, tg && tg.chapters, v => String(v));
    const subjectNames = new Set(Object.keys(a.subjects).concat(Object.keys((tg && tg.subjects) || {})));
    const subjRows = [];
    [...subjectNames].sort().forEach(s => {
      const act = a.subjects[s] || { minutes: 0, chapters: 0 }, t = (tg && tg.subjects && tg.subjects[s]) || {};
      if (t.hours || act.minutes) subjRows.push({ label: `${s} · hours`, actual: act.minutes, target: t.hours ? t.hours * 60 : null, fmtV: hrs });
      if (t.chapters || act.chapters) subjRows.push({ label: `${s} · chapters`, actual: act.chapters, target: t.chapters || null, fmtV: v => String(v) });
    });
    const all = rows.concat(subjRows), withTarget = all.filter(r => r.target);
    const met = withTarget.filter(r => r.actual >= r.target).length;
    const summary = h("p", "hm-summary");
    summary.textContent = withTarget.length ? `${met} of ${withTarget.length} targets met · ${withTarget.length - met} remaining` : (tg ? "No targets set for this month." : "No targets set for this month. Actual study is shown below.");
    box.appendChild(summary);
    const grid = h("div", "hm-grid");
    all.forEach(r => {
      const cell = h("div", "hm-row" + (r.target && r.actual >= r.target ? " is-met" : ""));
      const pct = r.target ? Math.min(100, Math.round(r.actual / r.target * 100)) : null;
      const top = h("div", "hm-top"); top.append(h("span", "", r.label), h("strong", "", r.target ? `${r.fmtV(r.actual)} / ${r.fmtV(r.target)} · ${pct}%` : r.fmtV(r.actual)));
      cell.appendChild(top);
      if (r.target) { const bar = h("div", "ht-bar"), f = h("i"); f.style.width = pct + "%"; bar.appendChild(f); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", r.label); bar.setAttribute("aria-valuenow", String(pct)); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); cell.appendChild(bar); }
      grid.appendChild(cell);
    });
    box.appendChild(grid);
    if (m === current && withTarget.length) {
      const dayN = new Date().getDate(), days = D.monthDays(m);
      const behind = withTarget.filter(r => r.actual < r.target && r.actual / r.target < dayN / days - 0.1);
      if (behind.length) box.appendChild(h("p", "muted-small hm-pace", `Behind pace (${Math.round(dayN / days * 100)}% of the month has passed): ${behind.map(r => r.label).join(", ")}.`));
    }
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
      const monthly = h("section", "card hm-card"); monthly.id = "homeMonthly"; monthly.setAttribute("aria-label", "Monthly study targets");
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
                      _editTarget: editTarget, _editMonth: editMonth, KINDS };
  const start = () => { build(); checkReminders(); };
  if (window.ApexBoot) ApexBoot.step("home-57", () => { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start(); });
  else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
