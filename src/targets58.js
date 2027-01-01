/* ==========================================
   APEX 5.8 — CUSTOM MONTHLY TARGETS AND LONG-TERM GOALS

   Two separate systems. Editing, completing or deleting one never changes
   the other.

   MONTHLY TARGETS  (page "targets", and a summary card on Home)
     apexCustomTargets  [ { id, month: "YYYY-MM", title, description,
                            type: "numeric"|"completion",
                            track: "manual" | a measured kind (see TRACKS),
                            subject, target, unit, progress,
                            status: "active"|"completed", completedAt,
                            deadline: "YYYY-MM-DD"|"", createdAt, updatedAt } ]
     Numeric targets have a target value and a unit; you update the
     progress yourself, or APEX counts it from your records (study hours,
     sessions, papers, chapters, tests, habits, workouts) for that month.
     Completion targets are done or not done. Going past the target keeps the
     real value (12 / 10, 120%) and counts as completed. Every month keeps
     its own targets, so earlier months stay as history.

   LONG-TERM GOALS  (page "goals")
     apexGoals  [ { id, title, description, type: "numeric"|"completion",
                    target, unit, progress, startDate, targetDate,
                    status: "not_started"|"in_progress"|"paused"|"completed",
                    completedAt, archived, createdAt, updatedAt } ]

   Both lists sync to your account (collections mtargets and goals) and are
   in every backup. 5.7's monthly study targets (apexMonthlyTargets) are
   left exactly as they were and are copied once into the new format.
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
  const MO = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const monthName = m => { const [y, mo] = m.split("-").map(Number); return `${MO[mo - 1]} ${y}`; };
  const shiftMonth = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const MONTH = /^\d{4}-\d{2}$/;
  const prettyDay = k => { const d = D.parse(k); return d ? `${d.getDate()} ${MO[d.getMonth()].slice(0, 3)} ${d.getFullYear()}` : k; };
  const num = v => { if (v === "" || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const round2 = n => Math.round(n * 100) / 100;
  const fmtNum = n => round2(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const MAX_VALUE = 1000000;

  /* ==================================================================
     SHARED: progress of a numeric item, safe for any stored value
     ================================================================== */
  function progressOf(value, target) {
    const v = Math.max(0, Number(value) || 0), t = Number(target) || 0;
    if (!(t > 0)) return { value: v, target: 0, pct: 0, over: false, reached: false };
    const pct = v / t * 100;
    return { value: v, target: t, pct, shown: Math.min(100, pct), over: v > t, reached: v >= t };
  }
  function bar(pct, label) {
    const box = h("div", "ht-bar"), f = h("i"); f.style.width = Math.max(0, Math.min(100, pct || 0)) + "%"; box.appendChild(f);
    box.setAttribute("role", "progressbar"); box.setAttribute("aria-label", label); box.setAttribute("aria-valuemin", "0"); box.setAttribute("aria-valuemax", "100");
    box.setAttribute("aria-valuenow", String(Math.round(Math.min(100, pct || 0)))); return box;
  }

  /* ==================================================================
     MONTHLY TARGETS
     ================================================================== */
  const T_KEY = "apexCustomTargets", META_KEY = "apexTargetsMeta";
  /* Ways a numeric target can count itself, for its month. */
  const TRACKS = {
    manual:            { label: "I update it myself", unit: "" },
    study_hours:       { label: "Study hours (from Study Logs)", unit: "h", subject: true },
    study_sessions:    { label: "Study sessions", unit: "sessions", subject: true },
    paper_sessions:    { label: "Paper Solving sessions", unit: "papers", subject: true },
    revision_sessions: { label: "Revision sessions", unit: "sessions", subject: true },
    chapters:          { label: "Chapters finished", unit: "chapters", subject: true },
    tests_logged:      { label: "Tests recorded", unit: "tests", subject: true },
    habit_checkins:    { label: "Habit check-ins", unit: "check-ins" },
    workouts:          { label: "Workouts logged", unit: "workouts" }
  };
  function cleanTarget(t) {
    if (!t || typeof t !== "object" || !t.id || typeof t.title !== "string" || !t.title.trim() || !MONTH.test(t.month || "")) return null;
    const type = t.type === "completion" ? "completion" : "numeric";
    const track = type === "numeric" && TRACKS[t.track] ? t.track : "manual";
    const target = type === "numeric" ? num(t.target) : null;
    if (type === "numeric" && !(target > 0)) return null;           // malformed: never shown with a broken bar
    return { ...t, type, track, target, progress: Math.max(0, num(t.progress) || 0), status: t.status === "completed" ? "completed" : "active",
             unit: String(t.unit || "").slice(0, 20), subject: String(t.subject || ""), deadline: D.DATE.test(t.deadline || "") ? t.deadline : "" };
  }
  const loadAll = () => (Array.isArray(read(T_KEY, [])) ? read(T_KEY, []) : []);
  const loadTargets = () => loadAll().map(cleanTarget).filter(Boolean);
  /* Saving keeps records this version cannot read (from a newer APEX) untouched. */
  function saveTargets(list) {
    const known = new Set(list.map(t => t.id));
    const keep = loadAll().filter(t => t && t.id && !known.has(t.id) && !cleanTarget(t));
    return write(T_KEY, keep.concat(list));
  }

  /* How far a target has got: measured from records, or entered by hand. */
  function measure(t) {
    if (t.type !== "numeric" || t.track === "manual") return t.progress;
    const inMonth = r => D.monthOf(r.date) === t.month;
    const subj = r => !t.subject || D.norm(r.subject) === D.norm(t.subject);
    const st = () => D.study().filter(r => inMonth(r) && !r.isTest && subj(r));
    switch (t.track) {
      case "study_hours": return round2(st().reduce((s, r) => s + r.minutes, 0) / 60);
      case "study_sessions": return st().length;
      case "paper_sessions": return st().filter(r => D.norm(r.type) === "paper solving").length;
      case "revision_sessions": return st().filter(r => D.norm(r.type) === "revision").length;
      case "chapters": return D.chapters().filter(c => inMonth(c) && subj(c)).length;
      case "tests_logged": return D.tests().filter(x => inMonth(x) && subj(x)).length;
      case "habit_checkins": return D.habitLogs().filter(l => inMonth(l) && l.completed).length;
      case "workouts": return D.fitness().filter(r => inMonth(r) && r.kind !== "rest").length;
      default: return 0;
    }
  }
  function stateOf(t, today = D.today()) {
    if (t.type === "completion") {
      const done = t.status === "completed";
      return { done, value: done ? 1 : 0, target: 1, pct: done ? 100 : 0, over: false, overdue: !done && !!t.deadline && t.deadline < today };
    }
    const p = progressOf(measure(t), t.target);
    const done = t.track === "manual" ? (t.status === "completed" || p.reached) : p.reached;
    return { done, value: p.value, target: p.target, pct: p.pct, over: p.over, overdue: !done && !!t.deadline && t.deadline < today };
  }
  /* Counted targets record the day they were first reached (and lose it if a
     record is deleted and they fall short again), so history and planning
     challenges know when a target was completed. */
  function settleStatuses() {
    const list = loadTargets(); let changed = false;
    list.forEach(t => {
      if (t.type !== "numeric") return;
      const s = stateOf(t);
      if (s.done && t.status !== "completed") { t.status = "completed"; t.completedAt = nowIso(); t.updatedAt = nowIso(); changed = true; }
      else if (!s.done && t.status === "completed" && t.track !== "manual") { t.status = "active"; delete t.completedAt; t.updatedAt = nowIso(); changed = true; }
    });
    if (changed) saveTargets(list);
    return changed;
  }
  const unitText = t => t.unit || (TRACKS[t.track] || {}).unit || "";
  function describe(t) {
    if (t.type === "completion") return "Done or not done";
    const bits = [`Target ${fmtNum(t.target)}${unitText(t) ? " " + unitText(t) : ""}`];
    bits.push(t.track === "manual" ? "updated by you" : `counted from ${TRACKS[t.track].label.replace(/ \(.*\)$/, "").toLowerCase()}`);
    if (t.subject) bits.push(t.subject);
    return bits.join(" · ");
  }

  async function editTarget(existing, month) {
    const t = existing || {};
    const subjects = D.subjectList();
    const cur = D.monthOf(D.today());
    const months = []; for (let i = -6; i <= 6; i++) months.push(shiftMonth(cur, i));
    const m0 = t.month || month || cur; if (!months.includes(m0)) months.unshift(m0);
    const v = await ApexDialog.form({
      title: existing ? "Edit monthly target" : "New monthly target",
      record: existing ? { label: existing.title, lines: [monthName(existing.month), describe(existing)] } : null,
      message: "Anything you want to achieve this month: 10 Physics papers, finishing the History syllabus, 150 maths problems…",
      fields: [
        { name: "title", label: "Target", value: t.title || "", required: true, maxlength: 80, placeholder: "e.g. Complete 10 Physics papers" },
        { name: "description", label: "Details", type: "textarea", value: t.description || "", maxlength: 300 },
        { name: "month", label: "Month", type: "select", value: m0, options: months.map(m => ({ value: m, label: monthName(m) })) },
        { name: "type", label: "Kind of target", type: "select", value: t.type || "numeric", options: [{ value: "numeric", label: "A number to reach" }, { value: "completion", label: "Done / not done" }] },
        { name: "target", label: "Target number (for a number to reach)", type: "number", value: t.target || "", min: 0.01, max: MAX_VALUE, step: "any" },
        { name: "unit", label: "Unit (e.g. papers, problems, pages)", value: t.unit || "", maxlength: 20 },
        { name: "track", label: "Progress", type: "select", value: t.track || "manual", options: Object.entries(TRACKS).map(([value, k]) => ({ value, label: k.label })) },
        { name: "subject", label: "Subject (for counted progress; empty = all subjects)", type: "select", value: t.subject || "", options: [{ value: "", label: "All subjects" }].concat(subjects.map(s => ({ value: s, label: s }))) },
        { name: "deadline", label: "Deadline", type: "date", value: t.deadline || "" }
      ],
      validate: v => {
        if (!v.title.trim()) return "Give the target a name.";
        if (v.type === "numeric") {
          const n = num(v.target);
          if (n === null || !(n > 0)) return "Enter a target number greater than 0.";
          if (n > MAX_VALUE) return `Keep the target under ${MAX_VALUE.toLocaleString("en-IN")}.`;
        }
        if (v.deadline && !D.parse(v.deadline)) return "Enter the deadline as a date, or leave it empty.";
        if (v.deadline && v.deadline < `${v.month}-01`) return "The deadline is before the target's month starts.";
        return null;
      }
    });
    if (!v) return null;
    const list = loadTargets(), now = nowIso();
    const type = v.type === "completion" ? "completion" : "numeric";
    const next = {
      ...(existing || {}), id: t.id || rid("mt-"), month: v.month, title: v.title.trim(), description: (v.description || "").trim(), type,
      track: type === "numeric" ? v.track : "manual", subject: type === "numeric" && TRACKS[v.track] && TRACKS[v.track].subject ? v.subject : "",
      target: type === "numeric" ? round2(num(v.target)) : null, unit: type === "numeric" ? (v.unit || "").trim() : "",
      progress: type === "numeric" ? Math.max(0, num(t.progress) || 0) : 0,
      status: t.status === "completed" ? "completed" : "active", deadline: v.deadline || "", createdAt: t.createdAt || now, updatedAt: now
    };
    if (next.status !== "completed") delete next.completedAt;
    const i = list.findIndex(x => x.id === next.id);
    if (i >= 0) list[i] = next; else list.push(next);
    if (!saveTargets(list)) { ApexDialog.notify("Could not save the target. Nothing was changed.", "bad"); return null; }
    settleStatuses();
    ApexDialog.notify(existing ? "Target updated." : "Target added.", "ok");
    refreshAll();
    return next;
  }
  function patchTarget(id, fn, okText) {
    const list = loadTargets(); const i = list.findIndex(x => x.id === id); if (i < 0) return false;
    const t = { ...list[i] }; fn(t); t.updatedAt = nowIso(); list[i] = t;
    if (!saveTargets(list)) { ApexDialog.notify("Could not save. Nothing was changed.", "bad"); return false; }
    if (t.type === "numeric") settleStatuses();
    if (okText) ApexDialog.notify(okText, "ok");
    refreshAll(); return true;
  }
  async function updateProgress(t) {
    const v = await ApexDialog.form({ title: "Update progress", record: { label: t.title, lines: [describe(t), `Now ${fmtNum(t.progress)} of ${fmtNum(t.target)}`] },
      fields: [{ name: "value", label: `Progress${unitText(t) ? " (" + unitText(t) + ")" : ""}`, type: "number", value: t.progress, min: 0, max: MAX_VALUE, step: "any", required: true }],
      validate: v => { const n = num(v.value); if (n === null) return "Enter a number."; if (n < 0) return "Progress cannot be negative."; if (n > MAX_VALUE) return "That number is too large."; return null; } });
    if (!v) return;
    const n = round2(num(v.value));
    patchTarget(t.id, x => { x.progress = n; if (n < x.target && x.status === "completed" && !x.completedByHand) { x.status = "active"; delete x.completedAt; } },
                n >= t.target ? `Target reached: ${t.title}` : "Progress saved.");
  }
  const addProgress = (t, step) => patchTarget(t.id, x => { x.progress = round2(Math.min(MAX_VALUE, Math.max(0, (num(x.progress) || 0) + step))); },
                                              (num(t.progress) || 0) + step >= t.target && (num(t.progress) || 0) < t.target ? `Target reached: ${t.title}` : null);
  const setDone = (t, on) => patchTarget(t.id, x => { x.status = on ? "completed" : "active"; if (on) { x.completedAt = nowIso(); x.completedByHand = true; } else { delete x.completedAt; delete x.completedByHand; } },
                                         on ? `Completed: ${t.title}` : "Marked as not done.");
  async function removeTarget(t) {
    const ok = await ApexDialog.confirm({ title: "Delete this target?", danger: true, confirmLabel: "Delete target",
      message: "It is removed from this month on every device. Long-term goals are not affected.", record: { label: t.title, lines: [monthName(t.month), describe(t)] } });
    if (!ok) return;
    const list = loadTargets().filter(x => x.id !== t.id);
    if (!saveTargets(list)) { ApexDialog.notify("Could not delete it. Nothing was changed.", "bad"); return; }
    ApexDialog.notify("Target deleted.", "ok"); refreshAll();
  }

  /* One target as a row: numbers, bar, deadline and actions. */
  function targetRow(t, today, compact) {
    const s = stateOf(t, today);
    const li = h("li", "mt-item" + (s.done ? " is-done" : "") + (s.overdue ? " is-overdue" : "")); li.dataset.id = t.id;
    const main = h("div", "mt-main");
    const top = h("div", "mt-top");
    top.append(h("strong", "mt-title", t.title));
    const pill = h("span", "mt-pill " + (s.done ? "done" : s.overdue ? "overdue" : "open"), s.done ? (s.over ? "Completed · exceeded" : "Completed") : s.overdue ? "Overdue" : "In progress");
    top.appendChild(pill);
    main.appendChild(top);
    if (t.description && !compact) main.appendChild(h("p", "mt-desc", t.description));
    if (t.type === "numeric") {
      const u = unitText(t);
      main.appendChild(h("span", "mt-nums", `${fmtNum(s.value)} / ${fmtNum(s.target)}${u ? " " + u : ""} · ${Math.round(s.pct)}%${t.track !== "manual" ? " · counted automatically" : ""}${t.subject ? " · " + t.subject : ""}`));
      main.appendChild(bar(s.pct, t.title));
    }
    const meta = [];
    if (t.deadline) meta.push(s.overdue ? `Was due ${prettyDay(t.deadline)}` : `Due ${prettyDay(t.deadline)}`);
    if (s.done && t.completedAt) meta.push(`Completed ${prettyDay(D.keyOf(new Date(t.completedAt)))}`);
    if (meta.length) main.appendChild(h("small", "mt-meta", meta.join(" · ")));
    li.appendChild(main);
    const acts = h("div", "mt-actions");
    if (t.type === "completion") {
      acts.appendChild(b(s.done ? "Mark not done" : "Mark done", s.done ? "secondary" : "", () => setDone(t, !s.done)));
    } else if (t.track === "manual") {
      if (!compact) { const one = b("+1", "secondary", () => addProgress(t, 1)); one.setAttribute("aria-label", `Add 1 to ${t.title}`); acts.appendChild(one); }
      acts.appendChild(b("Update", "secondary", () => updateProgress(t)));
      if (!s.done && !compact) acts.appendChild(b("Mark complete", "secondary", () => setDone(t, true)));
      if (s.done && t.completedByHand && !progressOf(t.progress, t.target).reached && !compact) acts.appendChild(b("Reopen", "secondary", () => setDone(t, false)));
    }
    if (!compact) { acts.append(b("Edit", "secondary", () => editTarget(t)), b("Delete", "record-delete", () => removeTarget(t))); }
    li.appendChild(acts);
    return li;
  }

  /* ---------- the Monthly targets page ---------- */
  const view = { month: null, status: "", q: "" };
  function renderTargetsPage() {
    const root = $("targetsRoot"); if (!root) return;
    migrate57();
    settleStatuses();
    const today = D.today(), cur = D.monthOf(today);
    if (!view.month) view.month = cur;
    const all = loadTargets();
    root.replaceChildren();
    const bar_ = h("div", "mt-bar card");
    const nav = h("div", "hm-nav");
    const prev = b("‹", "secondary", () => { view.month = shiftMonth(view.month, -1); renderTargetsPage(); }); prev.setAttribute("aria-label", "Previous month");
    const next = b("›", "secondary", () => { view.month = shiftMonth(view.month, 1); renderTargetsPage(); }); next.setAttribute("aria-label", "Next month");
    const label = h("strong", "mt-month", monthName(view.month)); label.setAttribute("aria-live", "polite");
    nav.append(prev, label, next);
    if (view.month !== cur) nav.appendChild(b("This month", "secondary", () => { view.month = cur; renderTargetsPage(); }));
    const tools = h("div", "mt-tools");
    const st = h("select"); st.setAttribute("aria-label", "Show"); st.id = "mtStatus";
    [["", "All targets"], ["open", "In progress"], ["done", "Completed"], ["overdue", "Overdue"]].forEach(([v, l]) => { const o = h("option", "", l); o.value = v; st.appendChild(o); });
    st.value = view.status; st.addEventListener("change", () => { view.status = st.value; renderTargetsPage(); });
    const q = h("input"); q.type = "search"; q.placeholder = "Search targets"; q.value = view.q; q.setAttribute("aria-label", "Search targets"); q.id = "mtSearch";
    q.addEventListener("input", () => { view.q = q.value; drawList(); });
    tools.append(st, q, b("Add target", "", () => editTarget(null, view.month)));
    bar_.append(nav, tools); root.appendChild(bar_);

    const listBox = h("div", "mt-list-box"); root.appendChild(listBox);
    function drawList() {
      listBox.replaceChildren();
      const inMonth = all.filter(t => t.month === view.month);
      const rows = inMonth.map(t => ({ t, s: stateOf(t, today) }));
      const doneN = rows.filter(r => r.s.done).length;
      const sum = h("p", "hm-summary");
      sum.textContent = inMonth.length ? `${doneN} of ${inMonth.length} completed · ${inMonth.length - doneN} remaining${rows.some(r => r.s.overdue) ? ` · ${rows.filter(r => r.s.overdue).length} overdue` : ""}`
                                       : (view.month < cur ? "No targets were set for this month." : "No targets for this month yet.");
      listBox.appendChild(sum);
      const ql = view.q.trim().toLowerCase();
      const shown = rows.filter(r => (!view.status || (view.status === "done" ? r.s.done : view.status === "overdue" ? r.s.overdue : !r.s.done)) &&
                                     (!ql || (r.t.title + " " + (r.t.description || "") + " " + (r.t.subject || "")).toLowerCase().includes(ql)));
      if (!inMonth.length) {
        const empty = h("div", "card mt-empty");
        empty.append(h("p", "", "Set as many targets as you like: a number to reach (papers, problems, hours, pages) or something to finish (a syllabus, a project). Targets can count themselves from your study logs."));
        empty.appendChild(b("Add your first target", "", () => editTarget(null, view.month)));
        listBox.appendChild(empty);
      } else if (!shown.length) listBox.appendChild(h("p", "empty-state", "No targets match."));
      else {
        /* Open first (overdue at the top), then completed. */
        shown.sort((a, z) => (a.s.done - z.s.done) || (z.s.overdue - a.s.overdue) || String(a.t.deadline || "9999").localeCompare(String(z.t.deadline || "9999")) || a.t.title.localeCompare(z.t.title));
        const ul = h("ul", "mt-list card"); shown.forEach(r => ul.appendChild(targetRow(r.t, today, false))); listBox.appendChild(ul);
      }
      /* Months with targets, for history. */
      const months = [...new Set(all.map(t => t.month))].sort().reverse();
      if (months.length > 1 || (months.length === 1 && months[0] !== view.month)) {
        const hist = h("div", "card mt-history"); hist.appendChild(h("h3", "", "History"));
        const ul = h("ul", "mt-months");
        months.forEach(m => {
          const ts = all.filter(t => t.month === m), dn = ts.filter(t => stateOf(t, today).done).length;
          const li = h("li"); const bt = b(`${monthName(m)} · ${dn} of ${ts.length} completed`, "secondary" + (m === view.month ? " on" : ""), () => { view.month = m; renderTargetsPage(); });
          li.appendChild(bt); ul.appendChild(li);
        });
        hist.appendChild(ul); listBox.appendChild(hist);
      }
    }
    drawList();
  }

  /* ---------- the Home card: this month at a glance ---------- */
  function renderHomeCard() {
    const box = $("homeMonthly"); if (!box) return;
    migrate57();
    const today = D.today(), m = D.monthOf(today);
    const list = loadTargets().filter(t => t.month === m);
    const rows = list.map(t => ({ t, s: stateOf(t, today) }));
    const done = rows.filter(r => r.s.done).length;
    box.replaceChildren();
    const head = h("div", "ht-head");
    const left = h("div"); left.append(h("h3", "", "Monthly targets"), h("p", "muted-small", `${monthName(m)} · day ${new Date().getDate()} of ${D.monthDays(m)}${list.length ? ` · ${done} of ${list.length} completed` : ""}`));
    const nav = h("div", "hm-nav"); nav.append(b("Add target", "secondary", () => editTarget(null, m)), b("All targets", "", () => apexOpenPage("targets")));
    head.append(left, nav); box.appendChild(head);
    if (!list.length) { box.appendChild(h("p", "hm-summary", "No targets for this month yet. Add anything you want to achieve: papers, problems, chapters, a syllabus.")); return; }
    box.appendChild(bar(done / list.length * 100, "Monthly targets completed"));
    rows.sort((a, z) => (a.s.done - z.s.done) || (z.s.overdue - a.s.overdue) || (z.s.pct - a.s.pct));
    const ul = h("ul", "mt-list is-compact"); rows.slice(0, 4).forEach(r => ul.appendChild(targetRow(r.t, today, true))); box.appendChild(ul);
    if (rows.length > 4) box.appendChild(b(`Show all ${rows.length} targets`, "secondary mt-more", () => apexOpenPage("targets")));
    const dayN = new Date().getDate(), days = D.monthDays(m);
    const behind = rows.filter(r => r.t.type === "numeric" && !r.s.done && r.s.pct / 100 < dayN / days - 0.1);
    if (behind.length) box.appendChild(h("p", "muted-small hm-pace", `Behind pace (${Math.round(dayN / days * 100)}% of the month has passed): ${behind.map(r => r.t.title).join(", ")}.`));
  }

  /* ---------- 5.7 → 5.8: copy the old monthly study targets once ---------- */
  function migrationAllowed() {
    const C = window.ApexCloud;
    if (!C || !C.enabled) return true;
    try { const st = C.status(); if (!st.signedIn || !st.linked) return true; return !!st.lastSync; } catch (e) { return true; }
  }
  function migrate57() {
    const meta = read(META_KEY, null);
    if (meta && meta.migrated57At) return false;
    if (!migrationAllowed()) return false;          // a signed-in device first downloads what the account already has
    const old = (Array.isArray(read("apexMonthlyTargets", [])) ? read("apexMonthlyTargets", []) : []).filter(m => m && MONTH.test(m.id || ""));
    const list = loadTargets(); const have = new Set(list.map(t => t.id));
    const slug = s => D.norm(s).replace(/[^a-z0-9]+/g, "-").slice(0, 30);
    let added = 0;
    old.forEach(m => {
      const at = m.createdAt || m.updatedAt || "2026-01-01T00:00:00.000Z";
      const add = (key, title, track, target, unit, subject) => {
        const id = `m57-${m.id}-${key}`;
        if (have.has(id) || !(Number(target) > 0)) return;
        list.push({ id, month: m.id, title, description: "Carried over from your 5.7 monthly study targets.", type: "numeric", track, subject: subject || "",
                    target: round2(Number(target)), unit, progress: 0, status: "active", deadline: "", createdAt: at, updatedAt: m.updatedAt || at, migratedFrom: "5.7" });
        have.add(id); added++;
      };
      add("hours", `Study ${fmtNum(m.totalHours)} hours`, "study_hours", m.totalHours, "h");
      add("sessions", `${fmtNum(m.sessions)} study sessions`, "study_sessions", m.sessions, "sessions");
      add("chapters", `Finish ${fmtNum(m.chapters)} chapters`, "chapters", m.chapters, "chapters");
      Object.entries(m.subjects || {}).forEach(([s, x]) => {
        if (!x) return;
        add(`h-${slug(s)}`, `${s}: ${fmtNum(x.hours)} hours`, "study_hours", x.hours, "h", s);
        add(`c-${slug(s)}`, `${s}: ${fmtNum(x.chapters)} chapters`, "chapters", x.chapters, "chapters", s);
      });
    });
    if (added && !saveTargets(list)) return false;
    write(META_KEY, { migrated57At: nowIso(), migratedCount: added, updatedAt: nowIso() });
    if (added) settleStatuses();
    return added > 0;
  }

  /* ==================================================================
     LONG-TERM GOALS
     ================================================================== */
  const G_KEY = "apexGoals";
  const STATUSES = { not_started: "Not started", in_progress: "In progress", paused: "Paused", completed: "Completed" };
  function cleanGoal(g) {
    if (!g || typeof g !== "object" || !g.id || typeof g.title !== "string" || !g.title.trim()) return null;
    const type = g.type === "completion" ? "completion" : "numeric";
    const target = type === "numeric" ? num(g.target) : null;
    if (type === "numeric" && !(target > 0)) return null;
    return { ...g, type, target, progress: Math.max(0, num(g.progress) || 0), status: STATUSES[g.status] ? g.status : "not_started", archived: !!g.archived,
             unit: String(g.unit || "").slice(0, 20), startDate: D.DATE.test(g.startDate || "") ? g.startDate : "", targetDate: D.DATE.test(g.targetDate || "") ? g.targetDate : "" };
  }
  const loadGoalsRaw = () => (Array.isArray(read(G_KEY, [])) ? read(G_KEY, []) : []);
  const loadGoals = () => loadGoalsRaw().map(cleanGoal).filter(Boolean);
  function saveGoals(list) {
    const known = new Set(list.map(g => g.id));
    const keep = loadGoalsRaw().filter(g => g && g.id && !known.has(g.id) && !cleanGoal(g));
    return write(G_KEY, keep.concat(list));
  }
  function goalState(g, today = D.today()) {
    const p = g.type === "numeric" ? progressOf(g.progress, g.target) : { pct: g.status === "completed" ? 100 : 0, over: false };
    const daysLeft = g.targetDate ? Math.round((D.parse(g.targetDate) - D.parse(today)) / 86400000) : null;
    const overdue = g.status !== "completed" && daysLeft !== null && daysLeft < 0;
    /* Where a numeric goal "should" be by today, with a start and a target date. */
    let expected = null;
    if (g.type === "numeric" && g.startDate && g.targetDate && g.targetDate > g.startDate && g.status !== "completed") {
      const total = (D.parse(g.targetDate) - D.parse(g.startDate)) / 86400000, gone = (D.parse(today) - D.parse(g.startDate)) / 86400000;
      if (gone > 0) expected = Math.min(100, gone / total * 100);
    }
    return { ...p, daysLeft, overdue, expected };
  }
  async function editGoal(existing) {
    const g = existing || {};
    const v = await ApexDialog.form({
      title: existing ? "Edit long-term goal" : "New long-term goal",
      record: existing ? { label: existing.title, lines: [STATUSES[existing.status]] } : null,
      message: "Something bigger than a month: a syllabus, a score, a skill, an exam.",
      fields: [
        { name: "title", label: "Goal", value: g.title || "", required: true, maxlength: 90, placeholder: "e.g. Score 250+ in JEE Main" },
        { name: "description", label: "Details", type: "textarea", value: g.description || "", maxlength: 500 },
        { name: "type", label: "How progress is tracked", type: "select", value: g.type || "completion", options: [{ value: "completion", label: "Done / not done" }, { value: "numeric", label: "A number to reach" }] },
        { name: "target", label: "Target number (for a number to reach)", type: "number", value: g.target || "", min: 0.01, max: MAX_VALUE, step: "any" },
        { name: "unit", label: "Unit (e.g. marks, chapters, km)", value: g.unit || "", maxlength: 20 },
        { name: "startDate", label: "Start date", type: "date", value: g.startDate || "" },
        { name: "targetDate", label: "Target date", type: "date", value: g.targetDate || "" }
      ],
      validate: v => {
        if (!v.title.trim()) return "Give the goal a name.";
        if (v.type === "numeric") { const n = num(v.target); if (n === null || !(n > 0)) return "Enter a target number greater than 0."; if (n > MAX_VALUE) return "That target is too large."; }
        if (v.startDate && !D.parse(v.startDate)) return "Enter the start as a date, or leave it empty.";
        if (v.targetDate && !D.parse(v.targetDate)) return "Enter the target date as a date, or leave it empty.";
        if (v.startDate && v.targetDate && v.targetDate < v.startDate) return "The target date is before the start date.";
        return null;
      }
    });
    if (!v) return null;
    const list = loadGoals(), now = nowIso(), type = v.type === "numeric" ? "numeric" : "completion";
    const next = { ...(existing || {}), id: g.id || rid("goal-"), title: v.title.trim(), description: (v.description || "").trim(), type,
                   target: type === "numeric" ? round2(num(v.target)) : null, unit: type === "numeric" ? (v.unit || "").trim() : "",
                   progress: type === "numeric" ? Math.max(0, num(g.progress) || 0) : 0, startDate: v.startDate || "", targetDate: v.targetDate || "",
                   status: g.status || "not_started", archived: !!g.archived, createdAt: g.createdAt || now, updatedAt: now };
    const i = list.findIndex(x => x.id === next.id);
    if (i >= 0) list[i] = next; else list.push(next);
    if (!saveGoals(list)) { ApexDialog.notify("Could not save the goal. Nothing was changed.", "bad"); return null; }
    ApexDialog.notify(existing ? "Goal updated." : "Goal added.", "ok"); renderGoalsPage();
    return next;
  }
  function patchGoal(id, fn, okText) {
    const list = loadGoals(); const i = list.findIndex(x => x.id === id); if (i < 0) return false;
    const g = { ...list[i] }; fn(g); g.updatedAt = nowIso(); list[i] = g;
    if (!saveGoals(list)) { ApexDialog.notify("Could not save. Nothing was changed.", "bad"); return false; }
    if (okText) ApexDialog.notify(okText, "ok");
    renderGoalsPage(); return true;
  }
  async function goalProgress(g) {
    const v = await ApexDialog.form({ title: "Update progress", record: { label: g.title, lines: [`Now ${fmtNum(g.progress)} of ${fmtNum(g.target)}${g.unit ? " " + g.unit : ""}`] },
      fields: [{ name: "value", label: `Progress${g.unit ? " (" + g.unit + ")" : ""}`, type: "number", value: g.progress, min: 0, max: MAX_VALUE, step: "any", required: true }],
      validate: v => { const n = num(v.value); if (n === null) return "Enter a number."; if (n < 0) return "Progress cannot be negative."; if (n > MAX_VALUE) return "That number is too large."; return null; } });
    if (!v) return;
    const n = round2(num(v.value));
    patchGoal(g.id, x => {
      x.progress = n;
      if (x.status === "not_started" && n > 0) x.status = "in_progress";
      if (n >= x.target && x.status !== "completed") { x.status = "completed"; x.completedAt = nowIso(); }
      else if (n < x.target && x.status === "completed") { x.status = "in_progress"; delete x.completedAt; }
    }, n >= g.target ? `Goal reached: ${g.title}` : "Progress saved.");
  }
  const setGoalStatus = (g, status, text) => patchGoal(g.id, x => {
    if (status === "completed") x.completedAt = nowIso(); else delete x.completedAt;
    if (status === "paused") x.pausedFrom = x.status; if (status !== "paused") delete x.pausedFrom;
    x.status = status;
  }, text);
  const resumeGoal = g => patchGoal(g.id, x => { x.status = x.pausedFrom && x.pausedFrom !== "paused" ? x.pausedFrom : "in_progress"; delete x.pausedFrom; }, `Resumed: ${g.title}`);
  const archiveGoal = (g, on) => patchGoal(g.id, x => { x.archived = on; }, on ? "Goal archived. Find it under Archived." : "Goal restored.");
  async function deleteGoal(g) {
    const ok = await ApexDialog.confirm({ title: "Delete this goal?", danger: true, confirmLabel: "Delete goal",
      message: "It is removed on every device. Archiving keeps it out of the way instead. Monthly targets are not affected.", record: { label: g.title, lines: [STATUSES[g.status]] } });
    if (!ok) return;
    if (!saveGoals(loadGoals().filter(x => x.id !== g.id))) { ApexDialog.notify("Could not delete it. Nothing was changed.", "bad"); return; }
    ApexDialog.notify("Goal deleted.", "ok"); renderGoalsPage();
  }
  function goalCard(g, today) {
    const s = goalState(g, today);
    const card = h("article", "card lg-card status-" + g.status + (s.overdue ? " is-overdue" : "") + (g.archived ? " is-archived" : "")); card.dataset.id = g.id;
    const top = h("div", "lg-top");
    top.append(h("h3", "lg-title", g.title), h("span", "mt-pill lg-status " + g.status, STATUSES[g.status]));
    card.appendChild(top);
    if (g.description) card.appendChild(h("p", "mt-desc", g.description));
    if (g.type === "numeric") {
      card.appendChild(h("span", "mt-nums", `${fmtNum(g.progress)} / ${fmtNum(g.target)}${g.unit ? " " + g.unit : ""} · ${Math.round(s.pct)}%${s.over ? " · exceeded" : ""}`));
      const wrap = h("div", "lg-bar"); wrap.appendChild(bar(s.pct, g.title));
      if (s.expected !== null) { const mark = h("i", "lg-pace"); mark.style.left = s.expected + "%"; mark.title = `Where you would be at an even pace: ${Math.round(s.expected)}%`; wrap.appendChild(mark); }
      card.appendChild(wrap);
    }
    const meta = [];
    if (g.startDate) meta.push(`Started ${prettyDay(g.startDate)}`);
    if (g.targetDate) meta.push(g.status === "completed" ? `Target ${prettyDay(g.targetDate)}` : s.overdue ? `${-s.daysLeft} day${s.daysLeft === -1 ? "" : "s"} past ${prettyDay(g.targetDate)}` : s.daysLeft === 0 ? "Due today" : `${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"} left · ${prettyDay(g.targetDate)}`);
    if (g.status === "completed" && g.completedAt) meta.push(`Completed ${prettyDay(D.keyOf(new Date(g.completedAt)))}`);
    if (s.expected !== null) meta.push(s.pct + 5 < s.expected ? "Behind an even pace" : "On pace");
    if (meta.length) card.appendChild(h("small", "mt-meta", meta.join(" · ")));
    const acts = h("div", "mt-actions");
    if (g.archived) acts.append(b("Restore", "", () => archiveGoal(g, false)), b("Delete", "record-delete", () => deleteGoal(g)));
    else {
      if (g.status === "not_started") acts.appendChild(b("Start", "", () => setGoalStatus(g, "in_progress", `Started: ${g.title}`)));
      if (g.type === "numeric" && g.status !== "completed" && g.status !== "paused") acts.appendChild(b("Update progress", g.status === "not_started" ? "secondary" : "", () => goalProgress(g)));
      if (g.status === "in_progress") acts.appendChild(b("Pause", "secondary", () => setGoalStatus(g, "paused", `Paused: ${g.title}`)));
      if (g.status === "paused") acts.appendChild(b("Resume", "", () => resumeGoal(g)));
      if (g.status !== "completed" && g.status !== "paused") acts.appendChild(b("Mark completed", "secondary", () => setGoalStatus(g, "completed", `Completed: ${g.title}`)));
      if (g.status === "completed") acts.appendChild(b("Reopen", "secondary", () => setGoalStatus(g, g.type === "numeric" && g.progress > 0 ? "in_progress" : "not_started", "Goal reopened.")));
      acts.append(b("Edit", "secondary", () => editGoal(g)), b("Archive", "secondary", () => archiveGoal(g, true)), b("Delete", "record-delete", () => deleteGoal(g)));
    }
    card.appendChild(acts);
    return card;
  }
  let gView = "active";
  function renderGoalsPage() {
    const root = $("goalsRoot"); if (!root) return;
    const today = D.today(), list = loadGoals();
    root.replaceChildren();
    const bar_ = h("div", "mt-bar card");
    const tabs = h("div", "rw-tabs"); tabs.setAttribute("role", "tablist");
    const counts = { active: list.filter(g => !g.archived && g.status !== "completed").length, completed: list.filter(g => !g.archived && g.status === "completed").length, archived: list.filter(g => g.archived).length };
    [["active", `Active (${counts.active})`], ["completed", `Completed (${counts.completed})`], ["archived", `Archived (${counts.archived})`]].forEach(([v, l]) => {
      const t = b(l, "secondary" + (gView === v ? " on" : ""), () => { gView = v; renderGoalsPage(); });
      t.setAttribute("role", "tab"); t.setAttribute("aria-selected", String(gView === v)); t.dataset.tab = v; tabs.appendChild(t);
    });
    bar_.append(tabs, b("New goal", "", () => editGoal(null)));
    root.appendChild(bar_);
    const shown = list.filter(g => gView === "archived" ? g.archived : !g.archived && (gView === "completed" ? g.status === "completed" : g.status !== "completed"));
    if (!list.length) {
      const empty = h("div", "card mt-empty");
      empty.append(h("p", "", "Long-term goals are the big things: a syllabus, an exam score, a skill. Give each one a target date and track it here, separately from your monthly targets."));
      empty.appendChild(b("Add your first goal", "", () => editGoal(null)));
      root.appendChild(empty); return;
    }
    if (!shown.length) { root.appendChild(h("p", "empty-state", gView === "active" ? "No active goals. Add one, or reopen a completed goal." : gView === "completed" ? "No completed goals yet." : "Nothing archived.")); return; }
    const order = { in_progress: 0, not_started: 1, paused: 2, completed: 3 };
    shown.sort((a, z) => (order[a.status] - order[z.status]) || String(a.targetDate || "9999").localeCompare(String(z.targetDate || "9999")) || a.title.localeCompare(z.title));
    const grid = h("div", "lg-grid"); shown.forEach(g => grid.appendChild(goalCard(g, today))); root.appendChild(grid);
  }

  /* ==================================================================
     WIRING
     ================================================================== */
  function refreshAll() {
    const safe = (n, f) => { try { f(); } catch (e) { console.error("APEX targets: " + n, e); } };
    safe("home", renderHomeCard);
    const p = $("targetsPage"); if (p && !p.hidden) safe("page", renderTargetsPage);
  }
  (window.APEX_PAGE_HOOKS = window.APEX_PAGE_HOOKS || []).push(name => {
    if (name === "targets") { view.month = null; renderTargetsPage(); }      // opening the page shows this month
    if (name === "goals") renderGoalsPage();
  });
  window.addEventListener("apex:synced", e => {
    const t = (e.detail && e.detail.touched) || [];
    migrate57();
    settleStatuses();
    refreshAll();
    if (t.includes("goals")) { const p = $("goalsPage"); if (p && !p.hidden) renderGoalsPage(); }
  });
  window.addEventListener("apex:sync-complete", () => { if (migrate57()) refreshAll(); });
  window.ApexTargets = { load: loadTargets, measure, stateOf, settleStatuses, editTarget, updateProgress, addProgress, setDone, remove: removeTarget,
                         renderPage: renderTargetsPage, renderHome: renderHomeCard, migrate57, TRACKS, progressOf };
  window.ApexGoals = { load: loadGoals, state: goalState, edit: editGoal, progress: goalProgress, setStatus: setGoalStatus, resume: resumeGoal,
                       archive: archiveGoal, remove: deleteGoal, render: renderGoalsPage, STATUSES };
})();
