/* ==========================================
   APEX 5.6 — SPECIAL DAYS
   Replaces the 5.x day planner. Birthdays, exams, anniversaries and other
   dates worth counting down to.

   Storage keys
     apexSpecialDays          [ { id, title, date:"YYYY-MM-DD", description,
                                  category, repeat:"once"|"yearly",
                                  createdAt, updatedAt, source? } ]
     apexSpecialDaysMeta      { migratedFromCalendar, migratedAt, migratedCount,
                                notified:{ day, ids:[] } }

   The old planner's key, apexEvents, is NEVER modified or deleted. On the
   first launch of 5.6 every planner event is copied in as a one-off special
   day (id "sd-cal-<event id>", so running the copy twice cannot duplicate
   anything). The original events stay in apexEvents and in every backup.

   All date arithmetic is done on calendar-day keys in the device's LOCAL
   timezone, converted with Date.UTC so a daylight-saving change can never
   make a countdown off by one.
   ========================================== */
(() => {
  const KEY = "apexSpecialDays", META_KEY = "apexSpecialDaysMeta", OLD_EVENTS_KEY = "apexEvents";
  const CATEGORIES = [
    ["birthday", "Birthday"], ["exam", "Exam"], ["anniversary", "Anniversary"],
    ["event", "Event"], ["other", "Other"]
  ];
  const CATEGORY_NAME = Object.fromEntries(CATEGORIES);
  const YEARLY_BY_DEFAULT = new Set(["birthday", "anniversary"]);

  const $ = id => document.getElementById(id);
  const read = (k, f) => (typeof readStorage === "function" ? readStorage(k, f) : f);
  const write = (k, v) => (typeof writeStorage === "function" ? writeStorage(k, v) : false);
  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (text, cls, fn) => { const b = mk("button", cls || "", text); b.type = "button"; b.addEventListener("click", fn); return b; };
  const todayKey = () => (window.ApexDate ? ApexDate.today() : new Date().toISOString().slice(0, 10));

  /* ---------- dates ---------- */
  function parseKey(k) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || ""));
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const probe = new Date(Date.UTC(y, mo - 1, d));
    if (probe.getUTCMonth() !== mo - 1) return null;          // 31 April, 30 Feb ...
    return { y, m: mo, d };
  }
  const dayNumber = p => Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
  const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const pad = n => String(n).padStart(2, "0");
  const keyOf = p => `${p.y}-${pad(p.m)}-${pad(p.d)}`;

  /* The date this special day next falls on, on or after `fromKey`.
     A yearly 29 February is kept on 28 February in non-leap years. */
  function nextOccurrence(item, fromKey) {
    const base = parseKey(item.date), from = parseKey(fromKey);
    if (!base || !from) return null;
    if (item.repeat !== "yearly") return { ...base, years: 0 };
    const inYear = y => ({ y, m: base.m, d: base.m === 2 && base.d === 29 && !isLeap(y) ? 28 : base.d });
    let at = inYear(from.y);
    if (dayNumber(at) < dayNumber(from)) at = inYear(from.y + 1);
    return { ...at, years: at.y - base.y };
  }
  function daysUntil(item, fromKey = todayKey()) {
    const next = nextOccurrence(item, fromKey), from = parseKey(fromKey);
    if (!next || !from) return null;
    return dayNumber(next) - dayNumber(from);
  }
  function countdownText(days) {
    if (days === null) return "";
    if (days === 0) return "Today";
    if (days === 1) return "Tomorrow";
    if (days === -1) return "Yesterday";
    if (days < 0) return `${-days} days ago`;
    return `${days} days`;
  }
  function prettyDate(p) {
    return new Date(p.y, p.m - 1, p.d, 12).toLocaleDateString("en-IN",
      { weekday: "short", day: "numeric", month: "long", year: "numeric" });
  }
  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  /* "Turns 18", "5th anniversary" — only for yearly days whose first year is
     in the past, so a birthday entered without a real birth year (this year)
     shows nothing rather than "turns 0". */
  function milestoneText(item, next) {
    if (item.repeat !== "yearly" || !next || next.years < 1) return "";
    if (item.category === "birthday") return `Turns ${next.years}`;
    if (item.category === "anniversary") return `${ordinal(next.years)} anniversary`;
    return "";
  }

  /* ---------- data ---------- */
  let items = [], meta = {}, editingId = null;
  const newId = () => "sd-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

  function clean(raw) {
    if (!raw || typeof raw !== "object") return null;
    const title = String(raw.title || "").trim().slice(0, 80);
    if (!title || !parseKey(raw.date)) return null;
    const category = CATEGORY_NAME[raw.category] ? raw.category : "other";
    return {
      id: String(raw.id || newId()),
      title, date: raw.date,
      description: String(raw.description || "").trim().slice(0, 300),
      category,
      repeat: raw.repeat === "yearly" ? "yearly" : "once",
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
      ...(raw.source ? { source: String(raw.source) } : {}),
      /* 5.7: pinned to Home (at most three), each with its own colour */
      ...(raw.pinned ? { pinned: true, pinColor: /^#[0-9a-f]{6}$/i.test(raw.pinColor || "") ? raw.pinColor : "#3678ff", pinnedAt: raw.pinnedAt || raw.updatedAt || new Date().toISOString() } : {})
    };
  }
  function load() {
    const raw = read(KEY, []);
    items = (Array.isArray(raw) ? raw : []).map(clean).filter(Boolean);
    const m = read(META_KEY, {});
    meta = m && typeof m === "object" ? m : {};
  }
  const save = () => write(KEY, items);
  const saveMeta = () => write(META_KEY, meta);

  /* One-time copy of the old planner's events. Additive and idempotent. */
  function migrateFromCalendar() {
    if (meta.migratedFromCalendar) return 0;
    const old = read(OLD_EVENTS_KEY, []);
    const list = Array.isArray(old) ? old : [];
    const have = new Set(items.map(i => i.id));
    let copied = 0;
    list.forEach(ev => {
      if (!ev || !ev.id || !ev.title || !parseKey(ev.date)) return;
      const id = "sd-cal-" + ev.id;
      if (have.has(id)) return;
      const time = ev.start ? (ev.end ? `${ev.start}–${ev.end}` : ev.start) : "";
      const description = [time && `Planner time: ${time}`, ev.notes].filter(Boolean).join(" · ");
      const item = clean({
        id, title: ev.title, date: ev.date, description,
        category: ev.category === "exam" ? "exam" : "event",
        repeat: "once", createdAt: ev.createdAt, source: "calendar"
      });
      if (item) { items.push(item); have.add(id); copied++; }
    });
    if (copied && !save()) { load(); return 0; }    // nothing half-written; try again next launch
    meta.migratedFromCalendar = true;
    meta.migratedAt = new Date().toISOString();
    meta.migratedCount = copied;
    saveMeta();
    return copied;
  }

  function upcomingSorted(from = todayKey()) {
    return items
      .map(item => ({ item, days: daysUntil(item, from), next: nextOccurrence(item, from) }))
      .filter(x => x.days !== null && x.days >= 0)
      .sort((a, b) => a.days - b.days || a.item.title.localeCompare(b.item.title));
  }
  function pastSorted(from = todayKey()) {
    return items
      .map(item => ({ item, days: daysUntil(item, from), next: nextOccurrence(item, from) }))
      .filter(x => x.days !== null && x.days < 0)
      .sort((a, b) => b.days - a.days);
  }

  /* ---------- form ---------- */
  function readForm() {
    return {
      title: $("sdTitle").value.trim(),
      date: $("sdDate").value,
      category: $("sdCategory").value,
      repeat: $("sdRepeat").checked ? "yearly" : "once",
      description: $("sdDescription").value.trim()
    };
  }
  function resetForm(message) {
    editingId = null;
    $("sdTitle").value = ""; $("sdDate").value = todayKey();
    $("sdCategory").value = "birthday"; $("sdRepeat").checked = true;
    $("sdRepeat").dataset.touched = "";
    $("sdDescription").value = "";
    $("sdFormTitle").textContent = "Add a special day";
    $("sdSave").textContent = "Add special day";
    $("sdCancel").hidden = true; $("sdDelete").hidden = true;
    $("sdMsg").textContent = message || "";
  }
  function startEdit(id) {
    const item = items.find(i => i.id === id); if (!item) return;
    editingId = id;
    $("sdTitle").value = item.title; $("sdDate").value = item.date;
    $("sdCategory").value = item.category; $("sdRepeat").checked = item.repeat === "yearly";
    $("sdRepeat").dataset.touched = "1";
    $("sdDescription").value = item.description;
    $("sdFormTitle").textContent = "Edit special day";
    $("sdSave").textContent = "Save changes";
    $("sdCancel").hidden = false; $("sdDelete").hidden = false;
    $("sdMsg").textContent = "";
    $("sdForm").scrollIntoView({ behavior: "smooth", block: "center" });
    $("sdTitle").focus({ preventScroll: true });
  }
  function submit(e) {
    e.preventDefault();
    const f = readForm(), msg = $("sdMsg");
    if (!f.title) { msg.textContent = "Give the special day a title."; return; }
    if (!parseKey(f.date)) { msg.textContent = "Pick a valid date."; return; }
    if (editingId) {
      const i = items.findIndex(x => x.id === editingId);
      if (i < 0) { resetForm("That special day no longer exists."); render(); return; }
      const before = items[i];
      items[i] = clean({ ...before, ...f, updatedAt: new Date().toISOString() });
      if (!save()) { items[i] = before; msg.textContent = "Could not save the changes. Nothing was changed."; return; }
      resetForm(`Saved “${f.title}”.`);
    } else {
      const item = clean({ ...f, id: newId(), createdAt: new Date().toISOString() });
      items.push(item);
      if (!save()) { items.pop(); msg.textContent = "Could not save this special day."; return; }
      const d = daysUntil(item);
      resetForm(`Added “${item.title}” — ${d === null ? "" : d >= 0 ? countdownText(d).toLowerCase() + (d > 1 ? " to go" : "") : "already passed"}.`);
    }
    render();
  }
  async function remove(id) {
    const item = items.find(i => i.id === id); if (!item) return;
    const ok = await ApexDialog.confirm({ title: "Delete this special day?", danger: true, confirmLabel: "Delete",
      message: "It is removed from Special Days on every device. This cannot be undone.",
      record: { label: item.title, lines: [`${item.date} · ${item.category || item.type || "Event"}${item.repeat === "yearly" ? " · every year" : ""}`, item.description] } });
    if (!ok) return;
    const before = items;
    items = items.filter(i => i.id !== id);
    if (!save()) { items = before; $("sdMsg").textContent = "Could not delete it. Nothing was changed."; return; }
    if (editingId === id) resetForm();
    $("sdMsg").textContent = `Deleted “${item.title}”.`;
    render();
  }

  /* ---------- pinning (5.7): at most three, shown as countdowns on Home ---------- */
  const PIN_COLOURS = ["#3678ff", "#ef3340", "#35cf88", "#ffb547", "#a78bfa", "#43d9e8", "#f15bb5"];
  const MAX_PINS = 3;
  async function togglePin(id) {
    load();
    const item = items.find(i => i.id === id); if (!item) return;
    const now = new Date().toISOString();
    if (item.pinned) {
      delete item.pinned; delete item.pinColor; delete item.pinnedAt; item.updatedAt = now;
      if (!save()) { ApexDialog.notify("Could not unpin it. Nothing was changed.", "bad"); load(); return; }
      ApexDialog.notify(`Unpinned “${item.title}”.`, "ok");
    } else {
      const pinned = items.filter(i => i.pinned);
      if (pinned.length >= MAX_PINS) {
        const drop = await ApexDialog.choose({ title: "Three days are already pinned",
          message: `Home shows up to ${MAX_PINS} countdowns. Unpin one to make room for “${item.title}”.`,
          options: pinned.map(p => ({ value: p.id, label: `Unpin ${p.title}` })) });
        if (!drop) return;
        load();
        const old = items.find(i => i.id === drop); if (old) { delete old.pinned; delete old.pinColor; delete old.pinnedAt; old.updatedAt = now; }
      }
      const used = new Set(items.filter(i => i.pinned && i.id !== id).map(i => i.pinColor));
      const v = await ApexDialog.form({ title: "Pin to Home", record: { label: item.title, lines: [item.date] },
        fields: [{ name: "colour", label: "Colour", type: "select", value: PIN_COLOURS.find(c => !used.has(c)) || PIN_COLOURS[0],
                   options: PIN_COLOURS.map(c => ({ value: c, label: { "#3678ff": "Blue", "#ef3340": "Red", "#35cf88": "Green", "#ffb547": "Amber", "#a78bfa": "Violet", "#43d9e8": "Cyan", "#f15bb5": "Pink" }[c] })) }],
        confirmLabel: "Pin" });
      if (!v) { load(); return; }
      const cur = items.find(i => i.id === id); if (!cur) return;
      cur.pinned = true; cur.pinColor = v.colour; cur.pinnedAt = now; cur.updatedAt = now;
      if (!save()) { ApexDialog.notify("Could not pin it. Nothing was changed.", "bad"); load(); return; }
      ApexDialog.notify(`Pinned “${item.title}” to Home.`, "ok");
    }
    render();
    try { window.dispatchEvent(new CustomEvent("apex:specialdays-changed")); } catch (e) {}
  }
  function setPinColour(id, colour) {
    load();
    const item = items.find(i => i.id === id);
    if (!item || !item.pinned || !/^#[0-9a-f]{6}$/i.test(colour)) return false;
    item.pinColor = colour; item.updatedAt = new Date().toISOString();
    const ok = save(); render();
    try { window.dispatchEvent(new CustomEvent("apex:specialdays-changed")); } catch (e) {}
    return ok;
  }

  /* ---------- rendering ---------- */
  function row({ item, days, next }) {
    const r = mk("div", "sd-row cat-" + item.category + (days === 0 ? " is-today" : ""));
    const count = mk("div", "sd-count");
    if (days !== null && days > 1) { count.append(mk("strong", "", String(days)), mk("small", "", "days")); }
    else count.append(mk("strong", "sd-count-word", countdownText(days)));
    const body = mk("div", "sd-body");
    body.appendChild(mk("strong", "sd-title", item.title));
    const bits = [prettyDate(next), CATEGORY_NAME[item.category]];
    if (item.repeat === "yearly") bits.push("every year");
    const ms = milestoneText(item, next); if (ms) bits.push(ms);
    body.appendChild(mk("p", "sd-meta", bits.join(" · ")));
    if (item.description) body.appendChild(mk("p", "sd-desc", item.description));
    const actions = mk("div", "sd-actions");
    const pin = button(item.pinned ? "Unpin" : "Pin to Home", "secondary sd-pin" + (item.pinned ? " on" : ""), () => togglePin(item.id));
    pin.setAttribute("aria-pressed", String(!!item.pinned));
    if (item.pinned) { const dot = mk("i", "sd-pin-dot"); dot.style.background = item.pinColor; pin.prepend(dot); }
    actions.append(pin, button("Edit", "secondary", () => startEdit(item.id)), button("Delete", "record-delete", () => remove(item.id)));
    r.append(count, body, actions);
    return r;
  }
  function renderHero(up) {
    const box = $("sdHero"); if (!box) return;
    box.replaceChildren();
    if (!up.length) {
      box.appendChild(mk("p", "sd-hero-empty", "Nothing coming up yet. Add a birthday, an exam or anything else you want to count down to."));
      return;
    }
    const first = up[0];
    const n = mk("div", "sd-hero-number");
    if (first.days > 1) n.append(mk("strong", "", String(first.days)), mk("span", "", "days to go"));
    else n.append(mk("strong", "sd-hero-word", countdownText(first.days)));
    const copy = mk("div", "sd-hero-copy");
    copy.append(mk("p", "sd-hero-kicker", "Next up"), mk("strong", "sd-hero-title", first.item.title),
      mk("p", "", [prettyDate(first.next), milestoneText(first.item, first.next)].filter(Boolean).join(" · ")));
    box.append(n, copy);
  }
  function render() {
    if (!$("sdList")) return;
    load();
    try { if (window.ApexHome) ApexHome.renderPinned(); } catch (e) {}
    const up = upcomingSorted(), past = pastSorted();
    renderHero(up);
    const list = $("sdList"); list.replaceChildren();
    if (!up.length) list.appendChild(mk("p", "empty-state", "No upcoming special days."));
    up.forEach(x => list.appendChild(row(x)));
    const pastBox = $("sdPast"), pastList = $("sdPastList");
    pastBox.hidden = !past.length;
    $("sdPastCount").textContent = past.length ? `(${past.length})` : "";
    pastList.replaceChildren(); past.forEach(x => pastList.appendChild(row(x)));
    updateHomeLine(up);
  }
  /* The single "next up" line on the Home page. */
  function updateHomeLine(up = (load(), upcomingSorted())) {
    const box = $("homeNext"); if (!box) return;
    const next = up.find(x => x.days <= 60);
    if (!next) { box.hidden = true; box.textContent = ""; return; }
    box.hidden = false;
    box.textContent = next.days === 0 ? `Today — ${next.item.title}`
      : `${next.item.title} — ${countdownText(next.days).toLowerCase()}${next.days > 1 ? " to go" : ""}`;
  }
  /* One reminder per special day, on the day itself, the first time APEX is
     open that day. Uses the existing in-app alert (toast, optional system
     notification and chime). */
  function remindToday() {
    load();
    const day = todayKey();
    if (!meta.notified || meta.notified.day !== day) meta.notified = { day, ids: [] };
    const due = items.filter(i => daysUntil(i, day) === 0 && !meta.notified.ids.includes(i.id));
    if (!due.length) return;
    due.forEach(i => {
      meta.notified.ids.push(i.id);
      const next = nextOccurrence(i, day), ms = milestoneText(i, next);
      if (typeof apexNotify === "function") apexNotify(`Today: ${i.title}`, ms || CATEGORY_NAME[i.category], "personal");
    });
    saveMeta();
  }

  function init() {
    const form = $("sdForm"); if (!form) return;
    const cat = $("sdCategory");
    CATEGORIES.forEach(([v, l]) => cat.appendChild(new Option(l, v)));
    /* Birthdays and anniversaries repeat by default, until you choose otherwise. */
    cat.addEventListener("change", () => { if (!$("sdRepeat").dataset.touched) $("sdRepeat").checked = YEARLY_BY_DEFAULT.has(cat.value); });
    $("sdRepeat").addEventListener("change", () => { $("sdRepeat").dataset.touched = "1"; });
    form.addEventListener("submit", submit);
    $("sdCancel").addEventListener("click", () => resetForm());
    $("sdDelete").addEventListener("click", () => { if (editingId) remove(editingId); });
    load();
    const copied = migrateFromCalendar();
    resetForm(copied ? `${copied} event${copied === 1 ? "" : "s"} from your old day planner ${copied === 1 ? "was" : "were"} copied here. The originals are kept in your backups.` : "");
    render();
    remindToday();
    if (window.ApexDate && ApexDate.onDayChange) ApexDate.onDayChange(() => { render(); remindToday(); });
  }

  window.ApexSpecialDays = {
    render, nextOccurrence, daysUntil, parseKey, countdownText, togglePin, setPinColour, PIN_COLOURS, MAX_PINS,
    pinned: () => (load(), items.filter(i => i.pinned).sort((a, b) => String(a.pinnedAt).localeCompare(String(b.pinnedAt)))),
    list: () => (load(), items.slice()), upcoming: upcomingSorted, migrateFromCalendar,
    KEY, META_KEY
  };
  window.renderSpecialDays = render;
  if (window.ApexBoot) ApexBoot.step("special-days", init); else init();
})();
