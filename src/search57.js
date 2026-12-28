/* ==========================================
   APEX 5.7 — ADVANCED SEARCH: Study logs, Tests, Fitness records

   One compact row of drop-downs per section. Filters combine (for example
   December 2026 + Physics + Revision). Every search runs over ALL of the
   section's records (including ones synced from other devices), not just the
   ones listed on the page. Results open the same edit and delete dialogs as
   the history lists, so changes update every total and chart.
   ========================================== */
(() => {
  const D = window.ApexData;
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const state = { study: {}, tests: {}, fitness: {} };
  const shown = { study: 25, tests: 25, fitness: 25 };
  const uniq = xs => [...new Set(xs.filter(Boolean))];

  function fitnessActivity(r) {
    if (r.kind === "strength") return r.exercise || "Strength";
    if (r.kind === "endurance") return r.activity || "Endurance";
    if (r.kind === "football") return "Football";
    if (r.kind === "other") return r.sport || "Other sport";
    if (r.kind === "rest") return "Rest day";
    return r.activity || r.category || "Session";
  }
  const fmtMin = m => { const hh = Math.floor(m / 60), mm = Math.round(m % 60); return hh ? `${hh}h ${mm}m` : `${mm}m`; };

  /* ---------- what each section can be filtered by ---------- */
  const DEFS = {
    study: {
      mount: "studySearch", label: "Search study logs",
      records: () => D.study(),
      filters: recs => [
        { key: "subject", label: "Subject", options: uniq(recs.map(r => r.subject)).sort() },
        { key: "type", label: "Study type", options: uniq(recs.map(r => r.type)).sort() },
        { key: "year", label: "Year", options: uniq(recs.map(r => r.date.slice(0, 4))).sort().reverse() },
        { key: "month", label: "Month", options: MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, "0"), label: m })) },
        { key: "date", label: "Date", type: "date" },
        { key: "done", label: "Chapter", options: [{ value: "yes", label: "Finished chapters only" }] },
        { key: "q", label: "Chapter or notes", type: "text" }
      ],
      test: (r, f) => (!f.subject || r.subject === f.subject) && (!f.type || r.type === f.type) && (!f.year || r.date.startsWith(f.year)) &&
                      (!f.month || r.date.slice(5, 7) === f.month) && (!f.date || r.date === f.date) && (!f.done || r.chapterDone) &&
                      (!f.q || (r.chapter + " " + (r.notes || "")).toLowerCase().includes(f.q.toLowerCase())),
      sort: (a, z) => z.date.localeCompare(a.date) || String(z.createdAt || "").localeCompare(String(a.createdAt || "")),
      summary: list => { const m = list.filter(r => !r.isTest).reduce((s, r) => s + r.minutes, 0); return `${list.length} record${list.length === 1 ? "" : "s"} · ${fmtMin(m)} of study${list.some(r => r.isTest) ? " (test time not included)" : ""}`; },
      row: r => {
        const row = h("div", "record-row"), d = h("div", "record-details");
        d.append(h("strong", "", `${r.subject} — ${r.chapter}`), h("p", "", `${r.date} · ${r.type} · ${fmtMin(r.minutes)}${r.chapterDone ? " · chapter finished" : ""}`));
        if (r.notes) d.appendChild(h("p", "record-notes", r.notes));
        const acts = h("div", "record-actions");
        acts.append(b("Edit", "secondary record-edit", () => editStudy(r)), b("Delete", "record-delete", () => deleteStudy(r)));
        row.append(d, acts); return row;
      }
    },
    tests: {
      mount: "tsSearch", label: "Search tests",
      records: () => (window.ApexTests ? ApexTests.list() : []).map(t => ({ ...t, pct: t.marks / t.max * 100 })),
      filters: recs => [
        { key: "subject", label: "Subject", options: uniq(recs.map(t => t.subject)).sort() },
        { key: "examType", label: "Exam type", options: uniq(recs.map(t => t.examType)).sort() },
        { key: "series", label: "Series", options: uniq(recs.map(t => t.series || t.name)).sort() },
        { key: "year", label: "Year", options: uniq(recs.map(t => t.date.slice(0, 4))).sort().reverse() },
        { key: "month", label: "Month", options: MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, "0"), label: m })) },
        { key: "date", label: "Date", type: "date" },
        { key: "band", label: "Score", options: [{ value: "90", label: "90% and above" }, { value: "75", label: "75–89%" }, { value: "60", label: "60–74%" }, { value: "40", label: "40–59%" }, { value: "0", label: "Below 40%" }] },
        { key: "q", label: "Test name", type: "text" }
      ],
      test: (t, f) => {
        const band = f.band === "" || f.band === undefined ? true : ({ "90": t.pct >= 90, "75": t.pct >= 75 && t.pct < 90, "60": t.pct >= 60 && t.pct < 75, "40": t.pct >= 40 && t.pct < 60, "0": t.pct < 40 })[f.band];
        return (!f.subject || t.subject === f.subject) && (!f.examType || t.examType === f.examType) && (!f.series || (t.series || t.name) === f.series) &&
               (!f.year || t.date.startsWith(f.year)) && (!f.month || t.date.slice(5, 7) === f.month) && (!f.date || t.date === f.date) && band &&
               (!f.q || `${t.name} ${t.series || ""} ${t.notes || ""}`.toLowerCase().includes(f.q.toLowerCase()));
      },
      sort: (a, z) => z.date.localeCompare(a.date) || String(z.createdAt || "").localeCompare(String(a.createdAt || "")),
      summary: list => { const g = list.reduce((s, t) => s + t.marks, 0), m = list.reduce((s, t) => s + t.max, 0); return `${list.length} test${list.length === 1 ? "" : "s"}${m ? ` · ${Math.round(g * 100) / 100} / ${Math.round(m * 100) / 100} marks (${(g / m * 100).toFixed(1)}%)` : ""}`; },
      row: t => {
        const row = ApexTests.historyRow(t);
        row.querySelector("[data-edit]").addEventListener("click", () => ApexTests.edit(t.id));
        row.querySelector("[data-del]").addEventListener("click", () => ApexTests.remove(t.id));
        row.querySelectorAll("[data-edit],[data-del]").forEach(x => { delete x.dataset.edit; delete x.dataset.del; });
        return row;
      }
    },
    fitness: {
      mount: "fitSearch", label: "Search fitness records",
      records: () => D.fitness().map(r => ({ ...r, act: fitnessActivity(r) })),
      filters: recs => [
        { key: "act", label: "Exercise or activity", options: uniq(recs.map(r => r.act)).sort() },
        { key: "kind", label: "Kind", options: [["strength", "Strength"], ["endurance", "Endurance"], ["football", "Football"], ["other", "Other sports"], ["rest", "Rest days"]].filter(([k]) => recs.some(r => r.kind === k)).map(([value, label]) => ({ value, label })) },
        { key: "year", label: "Year", options: uniq(recs.map(r => r.date.slice(0, 4))).sort().reverse() },
        { key: "month", label: "Month", options: MONTHS.map((m, i) => ({ value: String(i + 1).padStart(2, "0"), label: m })) },
        { key: "date", label: "Date", type: "date" },
        { key: "q", label: "Notes", type: "text" }
      ],
      test: (r, f) => (!f.act || r.act === f.act) && (!f.kind || r.kind === f.kind) && (!f.year || r.date.startsWith(f.year)) &&
                      (!f.month || r.date.slice(5, 7) === f.month) && (!f.date || r.date === f.date) &&
                      (!f.q || `${r.notes || ""} ${r.details || ""}`.toLowerCase().includes(f.q.toLowerCase())),
      sort: (a, z) => z.date.localeCompare(a.date) || String(z.createdAt || "").localeCompare(String(a.createdAt || "")),
      summary: list => {
        const bits = [`${list.length} record${list.length === 1 ? "" : "s"}`];
        const reps = list.filter(r => r.kind === "strength").reduce((s, r) => s + (Number(r.totalReps) || 0), 0); if (reps) bits.push(`${reps} reps`);
        const km = list.filter(r => r.kind === "endurance").reduce((s, r) => s + (Number(r.distance) || 0), 0); if (km) bits.push(`${Math.round(km * 10) / 10} km`);
        const mins = list.filter(r => r.kind === "football" || r.kind === "other" || r.kind === "endurance").reduce((s, r) => s + (Number(r.minutes) || 0), 0); if (mins) bits.push(`${mins} min`);
        return bits.join(" · ");
      },
      row: r => {
        const row = h("div", "record-row"), d = h("div", "record-details");
        const what = r.kind === "strength" ? `${r.act} — ${r.totalReps} reps (${(r.sets || []).join(" · ")})` : r.kind === "endurance" ? `${r.act} — ${r.distance} km in ${r.minutes} min`
          : r.kind === "football" ? `Football ${r.session || ""} — ${r.position || ""}, ${r.minutes} min` : r.kind === "rest" ? "Rest day" : `${r.act}${r.minutes ? " — " + r.minutes + " min" : ""}`;
        d.append(h("strong", "", what), h("p", "", r.date));
        if (r.notes) d.appendChild(h("p", "record-notes", r.notes));
        row.append(d, b("Delete", "record-delete", () => deleteFitness(r, what)));
        return row;
      }
    }
  };

  /* ---------- actions ---------- */
  async function editStudy(r) {
    const subjects = D.subjectList(), types = [...(document.getElementById("studyType") || { options: [] }).options].map(o => o.value);
    const v = await ApexDialog.form({ title: "Edit study record", record: { label: `${r.subject} — ${r.chapter}`, lines: [`${r.date} · ${r.type} · ${fmtMin(r.minutes)}`] },
      fields: [{ name: "subject", label: "Subject", type: "select", value: r.subject, options: subjects.includes(r.subject) ? subjects : subjects.concat(r.subject) },
               { name: "chapter", label: "Chapter or topic", value: r.chapter, required: true, maxlength: 120 },
               { name: "minutes", label: "Minutes", type: "number", value: r.minutes, required: true, min: 1, max: 1440, step: 1 },
               { name: "date", label: "Date", type: "date", value: r.date, required: true },
               { name: "type", label: "Study type", type: "select", value: r.type, options: types.includes(r.type) ? types : types.concat(r.type) },
               { name: "chapterDone", label: "Chapter finished", type: "select", value: r.chapterDone ? "yes" : "no", options: [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }] },
               { name: "notes", label: "Notes", type: "textarea", value: r.notes || "" }],
      validate: v => (!Number.isInteger(v.minutes) || v.minutes < 1 || v.minutes > 1440 ? "Minutes must be a whole number from 1 to 1440." : null) });
    if (!v) return;
    const ok = await window.updateStudyRecord(r.id, { subject: v.subject, chapter: v.chapter, minutes: v.minutes, date: v.date, type: v.type, chapterDone: v.chapterDone === "yes", notes: String(v.notes || "").trim() });
    if (!ok) { ApexDialog.notify("Could not save the changes. The record is unchanged.", "bad"); return; }
    try { renderAnalytics(); } catch (e) {}
    ApexDialog.notify("Study record updated.", "ok"); refresh("study");
  }
  async function deleteStudy(r) {
    const ok = await ApexDialog.confirm({ title: "Delete this study record?", danger: true, confirmLabel: "Delete record",
      message: "It is removed from your study totals and analytics on every device. This cannot be undone.",
      record: { label: `${r.subject} — ${r.chapter}`, lines: [`${r.date} · ${r.type} · ${fmtMin(r.minutes)}`, r.notes] } });
    if (!ok) return;
    if (await window.removeStudyRecord(r.id)) { try { renderAnalytics(); } catch (e) {} ApexDialog.notify("Study record deleted.", "ok"); }
    else ApexDialog.notify("Could not delete it. Nothing was changed.", "bad");
    refresh("study");
  }
  async function deleteFitness(r, what) {
    const ok = await ApexDialog.confirm({ title: "Delete this fitness record?", danger: true, confirmLabel: "Delete record",
      message: "It is removed from your fitness history, personal records and analytics on every device. This cannot be undone.", record: { label: what, lines: [r.date] } });
    if (!ok) return;
    try {
      fit = fit.filter(x => x.id !== r.id);
      if (typeof saveFit === "function") saveFit(); else ApexStore.write("apexFitnessRecords", fit);
      if (typeof renderFitness === "function") renderFitness();
      ApexDialog.notify("Fitness record deleted.", "ok");
    } catch (e) { ApexDialog.notify("Could not delete it. Nothing was changed.", "bad"); }
    refresh("fitness");
  }

  /* ---------- drawing ---------- */
  function mount(kind) {
    const def = DEFS[kind], host = $(def.mount); if (!host) return;
    if (!host.dataset.built) {
      host.dataset.built = "1"; host.classList.add("as-box");
      const bar = h("div", "as-bar"); bar.setAttribute("role", "search"); bar.setAttribute("aria-label", def.label);
      bar.id = def.mount + "Bar";
      const results = h("div", "as-results"); results.id = def.mount + "Results"; results.setAttribute("aria-live", "polite");
      host.append(h("h3", "as-title", def.label), bar, results);
    }
    drawBar(kind); drawResults(kind);
  }
  function drawBar(kind) {
    const def = DEFS[kind], bar = $(def.mount + "Bar"); if (!bar) return;
    const f = state[kind], recs = def.records(), had = bar.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    bar.replaceChildren();
    def.filters(recs).forEach(spec => {
      const wrap = h("label", "as-field"); wrap.appendChild(h("span", "", spec.label));
      let input;
      if (spec.type === "date" || spec.type === "text") { input = h("input"); input.type = spec.type; if (spec.type === "text") input.placeholder = "Contains…"; input.value = f[spec.key] || ""; }
      else {
        input = h("select"); input.appendChild(new Option("Any", ""));
        spec.options.forEach(o => input.appendChild(typeof o === "string" ? new Option(o, o) : new Option(o.label, o.value)));
        if (f[spec.key] && ![...input.options].some(o => o.value === f[spec.key])) input.appendChild(new Option(f[spec.key], f[spec.key]));
        input.value = f[spec.key] || "";
      }
      input.dataset.key = spec.key; input.setAttribute("aria-label", spec.label);
      input.addEventListener(spec.type === "text" ? "input" : "change", () => { f[spec.key] = input.value.trim(); shown[kind] = 25; drawResults(kind); });
      wrap.appendChild(input); bar.appendChild(wrap);
    });
    const active = Object.values(f).some(Boolean);
    const clear = b("Clear filters", "secondary as-clear", () => { state[kind] = {}; shown[kind] = 25; drawBar(kind); drawResults(kind); });
    clear.disabled = !active; bar.appendChild(clear);
    if (had) { const el = bar.querySelector(`[data-key="${had}"]`); if (el) el.focus(); }
  }
  function drawResults(kind) {
    const def = DEFS[kind], box = $(def.mount + "Results"); if (!box) return;
    const f = state[kind], active = Object.values(f).some(Boolean);
    const clear = $(def.mount + "Bar") && $(def.mount + "Bar").querySelector(".as-clear"); if (clear) clear.disabled = !active;
    box.replaceChildren();
    if (!active) { box.appendChild(h("p", "muted-small as-hint", "Choose one or more filters to search every record, including older ones.")); return; }
    const list = def.records().filter(r => def.test(r, f)).sort(def.sort);
    if (!list.length) { const e = h("div", "as-empty"); e.append(h("p", "", "No records match these filters."), b("Clear filters", "secondary", () => { state[kind] = {}; drawBar(kind); drawResults(kind); })); box.appendChild(e); return; }
    box.appendChild(h("p", "as-summary", def.summary(list)));
    list.slice(0, shown[kind]).forEach(r => { try { box.appendChild(def.row(r)); } catch (e) { console.error(e); } });
    if (list.length > shown[kind]) box.appendChild(b(`Show more (${list.length - shown[kind]})`, "secondary as-more", () => { shown[kind] += 50; drawResults(kind); }));
  }
  function refresh(kind) { if ($(DEFS[kind].mount + "Bar")) { drawBar(kind); drawResults(kind); } }

  /* Mount points and refresh hooks. */
  function ensureHosts() {
    const recs = $("studyRecords");
    if (recs && !$("studySearch")) { const x = h("div"); x.id = "studySearch"; recs.parentNode.insertBefore(x, recs); }
    const fr = $("fitRoot");
    if (fr && !$("fitSearch")) {
      const sec = h("section", "section"); sec.appendChild(h("h2", "", "Search records"));
      const card = h("div", "card"), x = h("div"); x.id = "fitSearch"; card.appendChild(x); sec.appendChild(card);
      fr.parentNode.insertBefore(sec, fr.nextSibling);
    }
  }
  function mountAll() { ensureHosts(); ["study", "tests", "fitness"].forEach(k => { try { mount(k); } catch (e) { console.error("APEX search: " + k, e); } }); }
  const wrap = (name, after) => { const o = window[name]; if (typeof o !== "function" || o.__search57) return; const w = function () { const r = o.apply(this, arguments); try { after(); } catch (e) {} return r; }; w.__search57 = true; window[name] = w; };
  function start() {
    mountAll();
    wrap("renderAnalytics", () => refresh("study"));
    wrap("renderFitness", () => refresh("fitness"));
    window.addEventListener("apex:synced", () => ["study", "tests", "fitness"].forEach(refresh));
  }
  window.ApexSearch = { mount: k => { ensureHosts(); mount(k); }, refresh, state, _defs: DEFS };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
