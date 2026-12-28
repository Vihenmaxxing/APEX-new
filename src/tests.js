/* ==========================================
   APEX TESTS — grade log and test analytics
   Storage key: apexTestScores
     [ { id, subject, name, date, marks, max, notes, createdAt } ]
   Time spent IN tests is not stored here. It comes from the Study logger:
   any study record whose type is "Test" is counted as test time, and is
   kept out of the per-subject study totals.
   ========================================== */
(() => {
  const KEY = "apexTestScores";
  const C = window.ApexCharts;
  if (!C) { console.error("APEX tests: charts.js did not load."); return; }
  const h = C.h;
  const $ = id => document.getElementById(id);

  let tests = [];
  let trendSubject = "ALL";
  let shown = 30;

  /* Performance bands for the pie chart. */
  const BANDS = [
    { label: "90–100%",   min: 90,        colour: "#35cf88" },
    { label: "75–89%",    min: 75,        colour: "#56b5ff" },
    { label: "60–74%",    min: 60,        colour: "#a78bfa" },
    { label: "40–59%",    min: 40,        colour: "#ffb547" },
    { label: "Below 40%", min: -Infinity, colour: "#ef3340" }
  ];

  /* ---------- data ---------- */
  const pctOf = t => t.marks / t.max * 100;
  const mean = list => list.reduce((a, b) => a + b, 0) / (list.length || 1);
  function load() {
    const raw = typeof readStorage === "function" ? readStorage(KEY, []) : [];
    tests = (Array.isArray(raw) ? raw : [])
      .filter(t => t && Number.isFinite(Number(t.marks)) && Number(t.max) > 0)
      .map(t => ({ ...t, marks: Number(t.marks), max: Number(t.max), date: String(t.date || ""), subject: String(t.subject || "Other") }));
  }
  function persist() { return typeof writeStorage === "function" ? writeStorage(KEY, tests) : false; }

  function studyList() { try { return Array.isArray(studyRecords) ? studyRecords : []; } catch (e) { return []; } }
  function testMinutes() {
    return studyList().filter(r => String(r.type || "").trim().toLowerCase() === "test")
      .reduce((s, r) => s + (Number(r.minutes) || 0), 0);
  }
  function fmtTime(m) { return `${Math.floor(m / 60)}h ${m % 60}m`; }

  function subjectOptions() {
    const src = $("studySubject");
    const list = src ? [...src.options].map(o => o.value)
      : ["Physics", "Chemistry", "Biology", "Mathematics", "History & Civics", "Geography", "English Language", "English Literature", "Hindi", "AI"];
    tests.forEach(t => { if (!list.includes(t.subject)) list.push(t.subject); });
    return list;
  }

  /* Per-subject statistics, scores in date order. */
  function bySubject() {
    const ordered = [...tests].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    const map = new Map();
    ordered.forEach(t => { if (!map.has(t.subject)) map.set(t.subject, []); map.get(t.subject).push(pctOf(t)); });
    return [...map.entries()].map(([subject, scores]) => {
      const n = scores.length, avg = mean(scores);
      const sd = n > 1 ? Math.sqrt(scores.reduce((s, x) => s + (x - avg) ** 2, 0) / n) : null;
      let delta = null;
      if (n >= 2) { const k = Math.floor(n / 2); delta = mean(scores.slice(k)) - mean(scores.slice(0, k)); }
      return { subject, n, avg, sd, best: Math.max(...scores), worst: Math.min(...scores), delta };
    });
  }

  /* ==================================================================
     5.7 — EXAM TYPES, GOALS, STEADINESS, TREND, VERDICT
     ================================================================== */
  const TYPES = ["Unit test", "Prelim", "Boards", "Mock", "Class test", "Other"];
  const GOALS_KEY = "apexTestGoals";
  let scope = "ALL";                     // which exam type the analysis compares
  const seriesOf = t => (t.series || t.name || "").trim();
  const typeOf = t => t.examType || "";
  const inScope = t => scope === "ALL" || typeOf(t) === scope;
  const sd = xs => { if (xs.length < 2) return null; const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)); };
  const slopeOf = ys => { const n = ys.length; if (n < 3) return null; const mx = (n - 1) / 2, my = mean(ys); let a = 0, d = 0; ys.forEach((y, i) => { a += (i - mx) * (y - my); d += (i - mx) ** 2; }); return d ? a / d : 0; };
  const fmt1 = x => (Math.round(x * 10) / 10).toFixed(1);
  const ordered = list => [...list].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

  function loadGoals() {
    const raw = typeof readStorage === "function" ? readStorage(GOALS_KEY, null) : null;
    const g = raw && typeof raw === "object" ? raw : {};
    const clean = x => ({ overall: Number(x && x.overall) > 0 ? Number(x.overall) : null, minimum: Number(x && x.minimum) > 0 ? Number(x.minimum) : null,
                          subjects: x && x.subjects && typeof x.subjects === "object" ? x.subjects : {} });
    const out = clean(g); out.byType = {};
    Object.entries(g.byType || {}).forEach(([k, v]) => { if (TYPES.includes(k)) out.byType[k] = clean(v); });
    return out;
  }
  /* The goal that applies to a subject within an exam type: the exam type's
     own goal first, then the general one. */
  function goalFor(subject, type) {
    const g = loadGoals(), t = type && g.byType[type] ? g.byType[type] : null;
    const pick = (o, k) => (o && o.subjects && o.subjects[subject] && Number(o.subjects[subject][k]) > 0 ? Number(o.subjects[subject][k]) : null);
    return {
      target: pick(t, "target") ?? (t && t.overall) ?? pick(g, "target") ?? g.overall,
      minimum: pick(t, "minimum") ?? (t && t.minimum) ?? pick(g, "minimum") ?? g.minimum,
      source: pick(t, "target") ? `${type} goal for ${subject}` : (t && t.overall) ? `${type} goal` : pick(g, "target") ? `goal for ${subject}` : g.overall ? "overall goal" : null
    };
  }
  function overallGoal(type) { const g = loadGoals(), t = type && g.byType[type]; return { target: (t && t.overall) || g.overall, minimum: (t && t.minimum) || g.minimum }; }
  const hasAnyGoal = () => { const g = loadGoals(); return !!(g.overall || g.minimum || Object.keys(g.subjects).length || Object.keys(g.byType).length); };

  /* Steadiness: how far scores usually sit from the subject's average.
     The sample standard deviation of the last (up to) 8 percentages in the
     chosen exam type. Needs 3 tests; 2 cannot show a pattern. */
  function steadinessOf(scores) {
    const last = scores.slice(-8);
    if (last.length < 3) return { label: "Not enough tests", tone: "flat", value: null, n: last.length,
      why: `Needs 3 tests to measure; ${last.length} so far.` };
    const v = sd(last), avg = mean(last);
    const [label, tone] = v <= 5 ? ["Very steady", "good"] : v <= 10 ? ["Steady", "good"] : v <= 15 ? ["Variable", "warn"] : ["Erratic", "bad"];
    return { label, tone, value: v, n: last.length, why: `Across your last ${last.length} tests your scores usually land within ±${fmt1(v)} points of ${fmt1(avg)}%. Under ±5 is very steady, ±5–10 steady, ±10–15 variable, over ±15 erratic.` };
  }
  /* Trend: the best-fit line through the last (up to) 8 scores, in points per
     test, and the last three tests against the three before them. */
  function trendOfScores(scores) {
    const last = scores.slice(-8);
    if (last.length < 3) return { label: "Not enough tests", tone: "flat", slope: null, n: last.length, why: `Needs 3 tests to judge a direction; ${last.length} so far.` };
    const sl = slopeOf(last);
    const recent = last.slice(-3), before = last.slice(-6, -3);
    const shift = before.length >= 2 ? mean(recent) - mean(before) : null;
    const [label, tone] = sl >= 1.5 ? ["Improving", "good"] : sl <= -1.5 ? ["Declining", "bad"] : ["Stable", "flat"];
    return { label, tone, slope: sl, shift, n: last.length,
      why: `Over your last ${last.length} tests the scores move ${sl >= 0 ? "up" : "down"} about ${fmt1(Math.abs(sl))} points per test` +
           (shift !== null ? `; your last 3 average ${fmt1(mean(recent))}% against ${fmt1(mean(before))}% for the 3 before` : "") +
           `. A change of 1.5 points per test or more counts as improving or declining.` };
  }
  /* Verdict: against your goals, strictly. Recent form is the average of the
     last 3 tests; one score under your minimum is flagged on its own. */
  function verdictFor(subject, scores, type) {
    const g = goalFor(subject, type === "ALL" ? null : type);
    if (scores.length < 2) return { label: "Too early", tone: "flat", why: `Only ${scores.length} test so far. A verdict needs at least 2, so one result is not over-read.` };
    const recent = scores.slice(-3), form = mean(recent), latest = scores[scores.length - 1], tr = trendOfScores(scores);
    if (!g.target && !g.minimum) return { label: "No goal set", tone: "flat", why: `Recent form ${fmt1(form)}%. Set a goal for this subject or exam type to get a verdict.` };
    const under = g.minimum ? recent.filter(x => x < g.minimum) : [];
    if (under.length) return { label: "Below minimum", tone: "bad", gap: g.target ? g.target - form : g.minimum - form,
      why: `${under.length} of your last ${recent.length} tests fell under your minimum of ${g.minimum}% (lowest ${fmt1(Math.min(...under))}%).` + (g.target ? ` Recent form ${fmt1(form)}% against a target of ${g.target}%.` : "") };
    if (!g.target) return { label: "Above minimum", tone: "ok", why: `All of your last ${recent.length} tests cleared your minimum of ${g.minimum}%. Set a target to judge more strictly.` };
    const gap = g.target - form;
    if (gap <= 0 && latest >= g.target - 2) return { label: "On target", tone: "good", gap,
      why: `Recent form ${fmt1(form)}% meets your ${g.source} of ${g.target}%` + (tr.label === "Declining" ? `, but scores are declining (${fmt1(tr.slope)} points per test).` : ".") };
    if (gap <= 0) return { label: "Slipping", tone: "warn", gap, why: `Recent form ${fmt1(form)}% meets your target of ${g.target}%, but your latest score was ${fmt1(latest)}%.` };
    const closing = tr.label === "Improving";
    return { label: gap <= 5 ? (closing ? "Closing in" : "Just short") : gap <= 12 ? "Below target" : "Well below target", tone: gap <= 5 ? "warn" : "bad", gap,
      why: `Recent form ${fmt1(form)}% is ${fmt1(gap)} points under your ${g.source} of ${g.target}%` + (closing ? `, and improving about ${fmt1(tr.slope)} points per test.` : tr.label === "Declining" ? `, and moving away from it.` : ".") };
  }

  /* Per-subject statistics for the chosen exam type. */
  function bySubjectScoped() {
    const map = new Map();
    ordered(tests.filter(inScope)).forEach(t => { if (!map.has(t.subject)) map.set(t.subject, []); map.get(t.subject).push(pctOf(t)); });
    return [...map.entries()].map(([subject, scores]) => {
      const n = scores.length, avg = mean(scores);
      return { subject, n, avg, scores, best: Math.max(...scores), worst: Math.min(...scores),
               steady: steadinessOf(scores), trend: trendOfScores(scores), verdict: verdictFor(subject, scores, scope),
               sd: steadinessOf(scores).value, delta: trendOfScores(scores).slope };
    });
  }
  const verdict = avg => avg >= 75 ? ["Strong", "good"] : avg >= 60 ? ["Solid", "ok"] : avg >= 40 ? ["Needs work", "warn"] : ["Critical", "bad"];
  const colourFor = pct => BANDS.find(b => pct >= b.min).colour;

  /* ---------- What the numbers say: every line states its evidence ---------- */
  function insightsFor(subs) {
    const out = [];
    if (!subs.length) return out;
    const typesSeen = new Set(tests.filter(inScope).map(typeOf));
    if (scope === "ALL" && (typesSeen.size > 1 || typesSeen.has(""))) {
      const named = [...typesSeen].filter(Boolean);
      if (named.length > 1 || (named.length && typesSeen.has("")))
        out.push({ tone: "info", title: "Different kinds of test", text: `These figures mix ${named.join(", ")}${typesSeen.has("") ? " and tests with no type" : ""}. Papers of different difficulty are not directly comparable: choose one exam type above for a fair comparison.` });
    }
    const measured = subs.filter(x => x.steady.value !== null);
    if (measured.length) {
      const bySd = [...measured].sort((a, b) => a.steady.value - b.steady.value || b.n - a.n || a.subject.localeCompare(b.subject));
      const most = bySd[0];
      out.push({ tone: "good", title: "Most consistent", text: `${most.subject}: within about ±${fmt1(most.steady.value)} points of ${fmt1(mean(most.scores.slice(-8)))}% over ${most.steady.n} tests.` });
      const least = bySd[bySd.length - 1];
      if (bySd.length > 1 && least !== most && least.steady.value >= 8)
        out.push({ tone: "warn", title: "Least consistent", text: `${least.subject}: swings about ±${fmt1(least.steady.value)} points, from ${fmt1(Math.min(...least.scores.slice(-8)))}% to ${fmt1(Math.max(...least.scores.slice(-8)))}% over ${least.steady.n} tests.` });
    } else out.push({ tone: "info", title: "Consistency", text: "Record 3 tests in a subject and APEX measures how steady it is." });
    const up = subs.filter(x => x.trend.label === "Improving").sort((a, b) => b.trend.slope - a.trend.slope);
    const down = subs.filter(x => x.trend.label === "Declining").sort((a, b) => a.trend.slope - b.trend.slope);
    if (up.length) out.push({ tone: "good", title: "Improving", text: up.map(x => `${x.subject} (+${fmt1(x.trend.slope)} points per test over ${x.trend.n})`).join(" · ") });
    if (down.length) out.push({ tone: "bad", title: "Declining", text: down.map(x => `${x.subject} (${fmt1(x.trend.slope)} points per test over ${x.trend.n})`).join(" · ") });
    if (hasAnyGoal()) {
      const below = subs.filter(x => ["Below minimum", "Well below target", "Below target", "Just short", "Closing in", "Slipping"].includes(x.verdict.label))
        .sort((a, b) => (b.verdict.gap || 0) - (a.verdict.gap || 0));
      const onT = subs.filter(x => x.verdict.label === "On target" || x.verdict.label === "Above minimum");
      if (below.length) out.push({ tone: "bad", title: "Below your goals", text: below.map(x => `${x.subject}: ${x.verdict.label.toLowerCase()}${x.verdict.gap > 0 ? ` (${fmt1(x.verdict.gap)} points short)` : ""}`).join(" · ") });
      if (onT.length) out.push({ tone: "good", title: "Meeting your goals", text: onT.map(x => x.subject).join(" · ") });
    } else out.push({ tone: "info", title: "Goals", text: "Set your goals above and every subject is judged against them." });
    const weak = subs.filter(x => x.n >= 2 && x.avg < 60 && x.trend.label !== "Improving" && !down.includes(x));
    if (weak.length) out.push({ tone: "warn", title: "Needs improvement", text: weak.map(x => `${x.subject} (${fmt1(x.avg)}% average over ${x.n} tests, not rising)`).join(" · ") });
    /* Last 30 days against the 30 before, when both have at least 2 tests. */
    const today = C.today(), d30 = C.addDays(today, -30), d60 = C.addDays(today, -60);
    const cur = tests.filter(t => inScope(t) && t.date > d30 && t.date <= today).map(pctOf), prev = tests.filter(t => inScope(t) && t.date > d60 && t.date <= d30).map(pctOf);
    if (cur.length >= 2 && prev.length >= 2) {
      const dlt = mean(cur) - mean(prev);
      out.push({ tone: Math.abs(dlt) < 2 ? "info" : dlt > 0 ? "good" : "bad", title: "Last 30 days", text: `${fmt1(mean(cur))}% across ${cur.length} tests, against ${fmt1(mean(prev))}% across ${prev.length} in the 30 days before (${dlt >= 0 ? "+" : ""}${fmt1(dlt)} points).` });
    }
    /* Subjects missing from the most recent series. */
    const ser = latestSeries();
    if (ser) {
      const have = new Set(tests.filter(t => seriesOf(t) === ser.name).map(t => t.subject));
      const usual = new Set(tests.filter(t => typeOf(t) === ser.type && ser.type).map(t => t.subject));
      const missing = [...usual].filter(x => !have.has(x));
      if (missing.length) out.push({ tone: "info", title: `Missing from ${ser.name}`, text: `No score recorded yet for ${missing.join(", ")}. Totals for ${ser.name} cover only the subjects recorded.` });
    }
    return out;
  }
  function latestSeries() {
    const withSeries = ordered(tests.filter(t => seriesOf(t)));
    if (!withSeries.length) return null;
    const last = withSeries[withSeries.length - 1];
    return { name: seriesOf(last), type: typeOf(last) };
  }

  /* ---------- page shell, built once ---------- */
  function buildShell(root) {
    root.innerHTML = `
      <section class="section am-first">
        <h2>Log a Test</h2>
        <p class="subtitle">Enter the marks you got. APEX works out the percentage and the analysis.</p>
        <div class="card">
          <div class="am-form">
            <label for="tsSubject">Subject</label><select id="tsSubject"></select>
            <label for="tsName">Test name</label><input id="tsName" maxlength="60" placeholder="e.g. Unit Test 2"/>
            <label for="tsType">Exam type</label><select id="tsType"></select>
            <label for="tsSeries">Exam series</label><input id="tsSeries" maxlength="60" list="tsSeriesList" placeholder="e.g. Prelim 1 (groups subjects for totals)"/>
            <datalist id="tsSeriesList"></datalist>
            <label for="tsDate">Date</label><input id="tsDate" type="date"/>
            <label for="tsMarks">Marks obtained</label><input id="tsMarks" type="number" min="0" step="0.5" inputmode="decimal" placeholder="e.g. 38"/>
            <label for="tsMax">Out of</label><input id="tsMax" type="number" min="1" step="0.5" inputmode="decimal" value="100"/>
            <label for="tsNotes">Notes (optional)</label><textarea id="tsNotes" placeholder="What went well? What cost you marks?"></textarea>
            <button id="tsSave" type="button">Save test</button>
            <p class="am-msg" id="tsMsg" role="status"></p>
          </div>
          <div class="ts-quick"><button class="secondary" id="tsSeriesEntry" type="button">Enter a whole series at once</button></div>
        </div>
      </section>
      <section class="section">
        <h2>Goals and verdict</h2>
        <p class="subtitle">Set what you are aiming for. Every verdict below is judged against it.</p>
        <div class="am-grid">
          <div class="card am-chart" id="tsGoals"></div>
          <div class="card am-chart" id="tsOverall"></div>
        </div>
      </section>
      <section class="section">
        <h2>Percentage calculator</h2>
        <p class="subtitle">Totals for one exam series, using each subject's own maximum marks.</p>
        <div class="card" id="tsCalc"></div>
      </section>
      <section class="section">
        <h2>Test Analytics</h2>
        <p class="subtitle">Where you are strong, where you are steady, and where to put the next hour.</p>
        <div class="ts-scope"><label for="tsScope">Compare</label><select id="tsScope" aria-label="Exam type to compare"></select><span class="muted-small" id="tsScopeNote"></span></div>
        <div class="stats-grid am-stats" id="tsStats"></div>
        <div class="am-grid">
          <div class="card am-chart"><h3>Average by subject</h3><div id="tsSubjectBars"></div></div>
          <div class="card am-chart"><h3>Grade spread</h3><div id="tsBands"></div></div>
          <div class="card am-chart wide">
            <div class="am-chart-head"><h3>Score trend</h3><select id="tsTrendSubject" aria-label="Subject for the trend chart"></select></div>
            <div id="tsTrend"></div>
          </div>
          <div class="card am-chart wide"><h3>Subject breakdown</h3><div class="am-tablewrap" id="tsTable"></div>
            <details class="ts-explain"><summary>What steadiness, trend and verdict mean</summary>
              <p><strong>Steadiness</strong> is how far your scores usually sit from your average in that subject: the standard deviation of your last 8 percentages (at least 3 tests) in the exam type chosen above. Under ±5 points is very steady, ±5–10 steady, ±10–15 variable, over ±15 erratic.</p>
              <p><strong>Trend</strong> is the direction of your last 8 scores (at least 3): the best-fit line through them, in points per test. +1.5 or more is improving, −1.5 or less declining, anything between is stable.</p>
              <p><strong>Verdict</strong> compares your recent form (the average of your last 3 tests) with your goal for that subject and exam type, falling back to your overall goal. Any of the last 3 under your minimum is “Below minimum”. Within 5 points under target is “Just short” (or “Closing in” when improving); 5–12 under is “Below target”; more is “Well below target”. With fewer than 2 tests there is no verdict.</p>
            </details>
          </div>
          <div class="card am-chart wide"><h3>What the numbers say</h3><div id="tsInsights"></div></div>
        </div>
      </section>
      <section class="section">
        <h2>Test History</h2>
        <div class="card"><div id="tsSearch"></div><div id="tsHistory"></div></div>
      </section>`;
    $("tsDate").value = C.today();
    $("tsSave").addEventListener("click", saveTest);
    $("tsSeriesEntry").addEventListener("click", enterSeries);
    $("tsTrendSubject").addEventListener("change", e => { trendSubject = e.target.value; renderTrend(); });
    $("tsScope").addEventListener("change", e => { scope = e.target.value; renderTests(); });
    $("tsHistory").addEventListener("click", e => {
      const del = e.target.closest("[data-del]"); if (del) removeTest(del.dataset.del);
      const ed = e.target.closest("[data-edit]"); if (ed) editTest(ed.dataset.edit);
      if (e.target.closest("[data-more]")) { shown += 30; renderHistory(); }
    });
  }

  /* ---------- actions ---------- */
  function saveTest() {
    const msg = $("tsMsg");
    const subject = $("tsSubject").value, name = $("tsName").value.trim(), date = $("tsDate").value;
    const marks = Number($("tsMarks").value), max = Number($("tsMax").value), notes = $("tsNotes").value.trim();
    if ($("tsMarks").value === "" || !Number.isFinite(marks) || marks < 0) { msg.textContent = "Enter the marks you got (0 or more)."; return; }
    if (!Number.isFinite(max) || max <= 0) { msg.textContent = "Enter what the test was out of."; return; }
    if (marks > max) { msg.textContent = "Marks obtained cannot be more than the total."; return; }
    if (!date) { msg.textContent = "Select the test date."; return; }
    const examType = $("tsType").value, series = $("tsSeries").value.trim();
    tests.push({
      id: "ts-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      subject, name, date, marks, max, notes, createdAt: new Date().toISOString(),
      ...(examType ? { examType } : {}), ...(series ? { series } : {})
    });
    if (!persist()) { tests.pop(); msg.textContent = "Could not save this test."; return; }
    msg.textContent = `Saved: ${subject}, ${marks}/${max} (${(marks / max * 100).toFixed(1)}%).`;
    $("tsName").value = ""; $("tsMarks").value = ""; $("tsNotes").value = "";
    renderTests();
  }
  async function removeTest(id) {
    const t = tests.find(x => x.id === id); if (!t) return;
    const ok = await ApexDialog.confirm({ title: "Delete this test record?", danger: true, confirmLabel: "Delete record",
      message: "It is removed from your test history and analytics on every device. This cannot be undone.",
      record: { label: `${t.subject}${t.name ? " — " + t.name : ""}`, lines: [`${t.date} · ${t.marks}/${t.max} (${pctOf(t).toFixed(1)}%)`, t.notes] } });
    if (!ok) return;
    const before = tests;
    tests = tests.filter(x => x.id !== id);
    if (!persist()) { tests = before; ApexDialog.notify("Could not delete it. Nothing was changed.", "bad"); return; }
    renderTests(); ApexDialog.notify("Test record deleted.", "ok");
  }

  /* Edit a saved test in place: same id, so nothing is duplicated. */
  async function editTest(id) {
    const t = tests.find(x => x.id === id); if (!t) return;
    const v = await ApexDialog.form({ title: "Edit test record", record: { label: `${t.subject}${t.name ? " — " + t.name : ""}`, lines: [`${t.date} · ${t.marks}/${t.max} (${pctOf(t).toFixed(1)}%)`] },
      fields: [
        { name: "subject", label: "Subject", type: "select", value: t.subject, options: subjectOptions() },
        { name: "name", label: "Test name", value: t.name || "", maxlength: 60 },
        { name: "examType", label: "Exam type", type: "select", value: t.examType || "", options: [{ value: "", label: "Not set" }].concat(TYPES) },
        { name: "series", label: "Exam series", value: t.series || "", maxlength: 60, placeholder: "e.g. Prelim 1" },
        { name: "date", label: "Date", type: "date", value: t.date, required: true },
        { name: "marks", label: "Marks obtained", type: "number", value: t.marks, required: true, min: 0, step: 0.5 },
        { name: "max", label: "Out of", type: "number", value: t.max, required: true, min: 0.5, step: 0.5 },
        { name: "notes", label: "Notes", type: "textarea", value: t.notes || "", maxlength: 500 }
      ],
      validate: v => !(v.max > 0) ? "Out of must be more than 0." : v.marks < 0 ? "Marks cannot be negative." : v.marks > v.max ? "Marks obtained cannot be more than the total." : null });
    if (!v) return;
    const i = tests.findIndex(x => x.id === id); if (i < 0) return;
    const before = tests[i];
    const next = { ...before, subject: v.subject, name: v.name, date: v.date, marks: v.marks, max: v.max, notes: String(v.notes || "").trim(), updatedAt: new Date().toISOString() };
    if (v.examType) next.examType = v.examType; else delete next.examType;
    if (v.series) next.series = v.series; else delete next.series;
    tests[i] = next;
    if (!persist()) { tests[i] = before; ApexDialog.notify("Could not save the changes. Nothing was changed.", "bad"); return; }
    renderTests(); ApexDialog.notify("Test record updated.", "ok");
  }

  /* Enter every subject of one series at once. A subject that already has a
     score in that series is updated, never added twice. */
  async function enterSeries() {
    const subjects = subjectOptions();
    const fields = [
      { name: "series", label: "Exam series", required: true, maxlength: 60, placeholder: "e.g. Prelim 1", value: latestSeries() ? latestSeries().name : "" },
      { name: "examType", label: "Exam type", type: "select", value: "Prelim", options: [{ value: "", label: "Not set" }].concat(TYPES) },
      { name: "date", label: "Date", type: "date", value: C.today(), required: true }
    ];
    subjects.forEach((sub, i) => fields.push({ name: `m${i}`, label: `${sub}: marks`, type: "number", min: 0, step: 0.5 }, { name: `x${i}`, label: `${sub}: out of`, type: "number", min: 0.5, step: 0.5 }));
    const v = await ApexDialog.form({ title: "Enter a whole series", message: "Fill in only the subjects you took. Each subject keeps its own maximum marks.", fields, confirmLabel: "Save series",
      validate: v => {
        let any = false;
        for (let i = 0; i < subjects.length; i++) {
          const m = v[`m${i}`], x = v[`x${i}`];
          if (m === "" && x === "") continue;
          if (m === "" || x === "") return `${subjects[i]}: enter both the marks and what it was out of.`;
          if (!(x > 0) || m < 0 || m > x) return `${subjects[i]}: marks must be between 0 and ${x || "the total"}.`;
          any = true;
        }
        return any ? null : "Enter the marks for at least one subject.";
      } });
    if (!v) return;
    const now = new Date().toISOString(), before = tests.slice();
    let added = 0, updated = 0;
    subjects.forEach((sub, i) => {
      const m = v[`m${i}`], x = v[`x${i}`]; if (m === "" || x === "") return;
      const ex = tests.find(t => t.subject === sub && seriesOf(t).toLowerCase() === v.series.toLowerCase() && (t.examType || "") === (v.examType || ""));
      if (ex) { Object.assign(ex, { marks: m, max: x, date: v.date, series: v.series, updatedAt: now }); if (v.examType) ex.examType = v.examType; updated++; }
      else { tests.push({ id: "ts-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + i, subject: sub, name: v.series, series: v.series,
                          ...(v.examType ? { examType: v.examType } : {}), date: v.date, marks: m, max: x, notes: "", createdAt: now }); added++; }
    });
    if (!persist()) { tests = before; ApexDialog.notify("Could not save the series. Nothing was changed.", "bad"); return; }
    calcSeries = v.series; renderTests();
    ApexDialog.notify(`${v.series}: ${added} added${updated ? `, ${updated} updated` : ""}.`, "ok");
  }

  async function editGoals() {
    const which = await ApexDialog.choose({ title: "Which goals?", message: "General goals apply to every test. Goals for an exam type (say Boards) take priority for that type.",
      options: [{ value: "ALL", label: "General goals", primary: true }].concat(TYPES.map(t => ({ value: t, label: t }))) });
    if (!which) return;
    const g = loadGoals(), cur = which === "ALL" ? g : (g.byType[which] || { overall: null, minimum: null, subjects: {} });
    const subs = subjectOptions().filter(x => tests.some(t => t.subject === x) || (cur.subjects && cur.subjects[x]));
    const fields = [{ name: "overall", label: "Overall percentage goal (%)", type: "number", value: cur.overall || "", min: 1, max: 100, step: 0.5 },
                    { name: "minimum", label: "Minimum acceptable (%)", type: "number", value: cur.minimum || "", min: 1, max: 100, step: 0.5 }];
    subs.forEach((x, i) => { const c = (cur.subjects || {})[x] || {}; fields.push({ name: `t${i}`, label: `${x}: target (%)`, type: "number", value: c.target || "", min: 1, max: 100, step: 0.5 }, { name: `n${i}`, label: `${x}: minimum (%)`, type: "number", value: c.minimum || "", min: 1, max: 100, step: 0.5 }); });
    const v = await ApexDialog.form({ title: which === "ALL" ? "General goals" : `Goals for ${which}`, message: "Percentages, so a test out of 80 and one out of 100 are judged the same way. Leave a box empty for no goal.", fields,
      validate: v => { const bad = Object.entries(v).find(([, x]) => x !== "" && !(x > 0 && x <= 100)); if (bad) return "Goals are percentages between 1 and 100.";
                      if (v.overall !== "" && v.minimum !== "" && v.minimum > v.overall) return "The minimum cannot be above the overall goal."; return null; } });
    if (!v) return;
    const pos = x => (x === "" ? null : Number(x));
    const next = { overall: pos(v.overall), minimum: pos(v.minimum), subjects: {} };
    subs.forEach((x, i) => { const tt = pos(v[`t${i}`]), nn = pos(v[`n${i}`]); if (tt || nn) next.subjects[x] = { target: tt, minimum: nn }; });
    const raw = typeof readStorage === "function" ? (readStorage(GOALS_KEY, null) || {}) : {};
    const doc = { overall: raw.overall || null, minimum: raw.minimum || null, subjects: raw.subjects || {}, byType: raw.byType || {} };
    if (which === "ALL") Object.assign(doc, next); else doc.byType[which] = next;
    doc.updatedAt = new Date().toISOString();
    if (!(typeof writeStorage === "function" && writeStorage(GOALS_KEY, doc))) { ApexDialog.notify("Could not save your goals.", "bad"); return; }
    renderTests(); ApexDialog.notify("Goals saved.", "ok");
  }

  /* ---------- rendering ---------- */
  function statCard(label, value, sub) {
    const card = h("div", "card stat-card");
    card.append(h("p", "", label), h("strong", "", value));
    if (sub) card.appendChild(h("small", "", sub));
    return card;
  }
  function renderStats(subs) {
    const box = $("tsStats"); box.replaceChildren();
    const list = tests.filter(inScope);
    const overall = list.length ? mean(list.map(pctOf)) : null;
    const ranked = [...subs].sort((a, b) => b.avg - a.avg);
    const best = ranked[0], worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;
    const timeCard = statCard("Time in tests", fmtTime(testMinutes()), "from the Study logger");
    timeCard.querySelector("strong").classList.add("am-test-colour");
    box.append(
      statCard("Tests logged", String(list.length), scope === "ALL" ? "" : scope),
      statCard("Overall average", overall === null ? "—" : overall.toFixed(1) + "%"),
      statCard("Strongest", best ? best.subject : "—", best ? best.avg.toFixed(1) + "% average" : ""),
      statCard("Needs work", worst ? worst.subject : "—", worst ? worst.avg.toFixed(1) + "% average" : ""),
      timeCard
    );
  }
  function renderSubjectBars(subs) {
    C.bars($("tsSubjectBars"),
      [...subs].sort((a, b) => b.avg - a.avg).map(x => ({
        label: x.subject, value: x.avg, display: x.avg.toFixed(1) + "%", colour: colourFor(x.avg),
        title: `${x.subject}: ${x.n} test${x.n === 1 ? "" : "s"}, best ${x.best.toFixed(0)}%, lowest ${x.worst.toFixed(0)}%`
      })), "No tests logged yet.");
  }
  function renderBands() {
    const list = tests.filter(inScope);
    const counts = BANDS.map(() => 0);
    list.forEach(t => { const p = pctOf(t); counts[BANDS.findIndex(b => p >= b.min)]++; });
    C.donut($("tsBands"),
      BANDS.map((b, i) => ({ label: b.label, value: counts[i], colour: b.colour, display: String(counts[i]) })),
      { big: String(list.length), small: list.length === 1 ? "Test" : "Tests" }, "No tests logged yet.");
  }
  function renderTrendOptions() {
    const sel = $("tsTrendSubject"), subjects = [...new Set(tests.filter(inScope).map(t => t.subject))];
    if (trendSubject !== "ALL" && !subjects.includes(trendSubject)) trendSubject = "ALL";
    sel.replaceChildren(new Option("All subjects", "ALL"));
    subjects.forEach(s => sel.appendChild(new Option(s, s)));
    sel.value = trendSubject;
  }
  function renderTrend() {
    const list = ordered(tests.filter(t => inScope(t) && (trendSubject === "ALL" || t.subject === trendSubject)));
    const g = trendSubject === "ALL" ? overallGoal(scope === "ALL" ? null : scope) : goalFor(trendSubject, scope === "ALL" ? null : scope);
    const refs = [{ value: 60 }]; if (g.target) refs.push({ value: g.target, label: "Goal" });
    C.line($("tsTrend"),
      list.map(t => ({ label: C.shortDate(t.date), value: pctOf(t), title: `${t.subject}${t.name ? " · " + t.name : ""}: ${t.marks}/${t.max} (${pctOf(t).toFixed(1)}%) on ${t.date}` })),
      { yMin: 0, yMax: 100, yFormat: v => v + "%", refLines: refs, aria: "Test scores over time", emptyMessage: "No tests logged yet." });
  }
  function pill(text, tone, title) { const p = h("span", "am-pill " + tone, text); if (title) p.title = title; return p; }
  function renderTable(subs) {
    const box = $("tsTable"); box.replaceChildren();
    if (!subs.length) { box.appendChild(h("p", "am-empty", "No tests logged yet.")); return; }
    const table = h("table", "am-table"), head = h("tr");
    ["Subject", "Tests", "Average", "Best", "Lowest", "Steadiness", "Trend", "Verdict"].forEach(t => head.appendChild(h("th", "", t)));
    table.appendChild(h("thead")).appendChild(head);
    const body = h("tbody");
    [...subs].sort((a, b) => b.avg - a.avg).forEach(x => {
      const tr = h("tr");
      const steadyCell = h("td"); steadyCell.append(pill(x.steady.label, x.steady.tone, x.steady.why)); if (x.steady.value !== null) steadyCell.appendChild(h("span", "am-muted", " ±" + fmt1(x.steady.value)));
      const trendCell = h("td"); trendCell.append(pill(x.trend.label, x.trend.tone, x.trend.why)); if (x.trend.slope !== null) trendCell.appendChild(h("span", "am-muted", ` ${x.trend.slope >= 0 ? "+" : ""}${fmt1(x.trend.slope)}/test`));
      const verdictCell = h("td"); verdictCell.appendChild(pill(x.verdict.label, x.verdict.tone, x.verdict.why));
      tr.append(h("td", "am-strong", x.subject), h("td", "", String(x.n)), h("td", "", x.avg.toFixed(1) + "%"),
        h("td", "", x.best.toFixed(0) + "%"), h("td", "", x.worst.toFixed(0) + "%"), steadyCell, trendCell, verdictCell);
      body.appendChild(tr);
      const why = h("tr", "ts-why"), td = h("td"); td.colSpan = 8;
      td.append(h("span", "", `Steadiness: ${x.steady.why}`), h("span", "", `Trend: ${x.trend.why}`), h("span", "", `Verdict: ${x.verdict.why}`));
      why.appendChild(td); body.appendChild(why);
    });
    table.appendChild(body); box.appendChild(table);
  }
  function renderInsights(subs) {
    const box = $("tsInsights"); box.replaceChildren();
    const items = insightsFor(subs);
    if (!items.length) { box.appendChild(h("p", "am-empty", "Log a test and the analysis appears here.")); return; }
    const list = h("ul", "am-insights");
    items.forEach(i => { const li = h("li", "am-insight " + i.tone); li.append(h("strong", "", i.title), h("span", "", i.text)); list.appendChild(li); });
    box.appendChild(list);
  }
  function renderGoals() {
    const box = $("tsGoals"); box.replaceChildren();
    const head = h("div", "am-chart-head"); head.append(h("h3", "", "Your goals"), (() => { const x = h("button", "secondary", "Set goals"); x.type = "button"; x.id = "tsGoalsEdit"; x.addEventListener("click", editGoals); return x; })());
    box.appendChild(head);
    const g = loadGoals();
    if (!hasAnyGoal()) { box.appendChild(h("p", "am-empty", "No goals yet. Set an overall percentage, a minimum you will accept, targets per subject, and different goals for Prelims, Boards and other exam types.")); return; }
    const ul = h("ul", "ts-goal-list");
    const line = (title, o) => {
      const bits = [];
      if (o.overall) bits.push(`target ${o.overall}%`); if (o.minimum) bits.push(`minimum ${o.minimum}%`);
      const subs = Object.entries(o.subjects || {}).map(([k, v]) => `${k} ${v.target ? v.target + "%" : ""}${v.minimum ? ` (min ${v.minimum}%)` : ""}`.trim());
      if (subs.length) bits.push(subs.join(", "));
      if (bits.length) { const li = h("li"); li.append(h("strong", "", title + ": "), bits.join(" · ")); ul.appendChild(li); }
    };
    line("All tests", g); Object.entries(g.byType).forEach(([k, v]) => line(k, v));
    box.appendChild(ul);
  }
  /* The overall verdict: recent form against the overall goal, which subjects
     fall short, whether things are moving towards the goal, and the single
     most important weakness. Every line says what it is based on. */
  function renderOverall(subs) {
    const box = $("tsOverall"); box.replaceChildren();
    box.appendChild(h("h3", "", scope === "ALL" ? "Verdict" : `Verdict · ${scope}`));
    const list = ordered(tests.filter(inScope));
    if (list.length < 2) { box.appendChild(h("p", "am-empty", `A verdict needs at least 2 tests${scope === "ALL" ? "" : " of this type"}; ${list.length} so far.`)); return; }
    const g = overallGoal(scope === "ALL" ? null : scope);
    const recent = list.slice(-Math.min(list.length, Math.max(3, subs.length))), form = mean(recent.map(pctOf));
    const tr = trendOfScores(list.map(pctOf));
    let head, tone;
    if (!g.target && !g.minimum && !hasAnyGoal()) { head = `Recent form ${fmt1(form)}%. Set goals to get a verdict.`; tone = "flat"; }
    else if (g.target) { const gap = g.target - form; head = gap <= 0 ? `Meeting your goal: ${fmt1(form)}% against ${g.target}%.` : `Not meeting your goal: ${fmt1(form)}% against ${g.target}% (${fmt1(gap)} points short).`; tone = gap <= 0 ? "good" : gap <= 5 ? "warn" : "bad"; }
    else { head = `Recent form ${fmt1(form)}%.`; tone = "flat"; }
    const p = h("p", "ts-verdict " + tone, head); box.appendChild(p);
    const ul = h("ul", "ts-verdict-list");
    const add = (t, x) => { const li = h("li"); li.append(h("strong", "", t + ": "), x); ul.appendChild(li); };
    add("Based on", `your last ${recent.length} test${recent.length === 1 ? "" : "s"} (${recent[0].date} to ${recent[recent.length - 1].date})${scope === "ALL" ? ", all exam types" : ""}`);
    const below = subs.filter(x => ["Below minimum", "Well below target", "Below target", "Just short", "Closing in", "Slipping"].includes(x.verdict.label));
    if (hasAnyGoal()) add("Below expectations", below.length ? below.map(x => `${x.subject} (${x.verdict.label.toLowerCase()})`).join(", ") : "none");
    add("Direction", tr.slope === null ? tr.why : `${tr.label.toLowerCase()}: ${tr.why}`);
    if (g.target && tr.slope !== null) add("Towards your goal", form >= g.target ? (tr.label === "Declining" ? "currently met, but scores are falling" : "met") : tr.label === "Improving" ? "yes, closing the gap" : tr.label === "Declining" ? "no, the gap is growing" : "not yet; scores are flat, so the gap is not closing");
    const judged = subs.filter(x => x.n >= 2);
    let weak = null;
    if (hasAnyGoal()) weak = [...judged].filter(x => (x.verdict.gap || 0) > 0 || x.verdict.label === "Below minimum").sort((a, b) => (b.verdict.label === "Below minimum") - (a.verdict.label === "Below minimum") || (b.verdict.gap || 0) - (a.verdict.gap || 0))[0];
    if (!weak) weak = [...judged].filter(x => x.avg < 75 || x.trend.label === "Declining").sort((a, b) => (b.trend.label === "Declining") - (a.trend.label === "Declining") || a.avg - b.avg)[0];
    add("Most important weakness", weak ? `${weak.subject}: ${weak.verdict.label !== "No goal set" && weak.verdict.label !== "Too early" ? weak.verdict.why : `${fmt1(weak.avg)}% average over ${weak.n} tests, ${weak.trend.label.toLowerCase()}`}` : judged.length ? "none stands out" : "needs at least 2 tests in a subject");
    box.appendChild(ul);
  }

  /* ---------- percentage calculator ---------- */
  let calcSeries = "";
  function renderCalc() {
    const box = $("tsCalc"); box.replaceChildren();
    const series = [...new Set(ordered(tests).map(seriesOf).filter(Boolean))].reverse();
    if (!series.length) { box.appendChild(h("p", "am-empty", "Give tests an exam series (for example “Prelim 1”), or use “Enter a whole series at once”, and the totals appear here.")); return; }
    if (!series.includes(calcSeries)) calcSeries = series[0];
    const row = h("div", "ts-scope");
    const lab = h("label", "", "Series"); lab.htmlFor = "tsCalcSeries";
    const sel = h("select"); sel.id = "tsCalcSeries"; series.forEach(x => sel.appendChild(new Option(x, x))); sel.value = calcSeries;
    sel.addEventListener("change", () => { calcSeries = sel.value; renderCalc(); });
    row.append(lab, sel); box.appendChild(row);
    const rows = ordered(tests.filter(t => seriesOf(t) === calcSeries));
    /* One score per subject: the latest, if a subject was recorded twice. */
    const bySub = new Map(); rows.forEach(t => bySub.set(t.subject, t));
    const picked = [...bySub.values()];
    const got = picked.reduce((a, t) => a + t.marks, 0), max = picked.reduce((a, t) => a + t.max, 0), pct = max ? got / max * 100 : 0;
    const types = [...new Set(picked.map(typeOf).filter(Boolean))];
    const g = overallGoal(types.length === 1 ? types[0] : null);
    const table = h("table", "am-table ts-calc"), head = h("tr");
    ["Subject", "Marks", "Out of", "Percentage", "Against goal"].forEach(x => head.appendChild(h("th", "", x)));
    table.appendChild(h("thead")).appendChild(head);
    const body = h("tbody");
    picked.sort((a, b) => pctOf(b) - pctOf(a)).forEach(t => {
      const p = pctOf(t), sg = goalFor(t.subject, types.length === 1 ? types[0] : null), tr = h("tr");
      const vs = h("td"); vs.appendChild(sg.target ? pill(p >= sg.target ? `+${fmt1(p - sg.target)}` : fmt1(p - sg.target), p >= sg.target ? "good" : sg.minimum && p < sg.minimum ? "bad" : "warn", `Goal ${sg.target}%`) : h("span", "am-muted", "no goal"));
      tr.append(h("td", "am-strong", t.subject), h("td", "", String(t.marks)), h("td", "", String(t.max)), h("td", "", p.toFixed(1) + "%"), vs);
      body.appendChild(tr);
    });
    const tot = h("tr", "am-total");
    const totVs = h("td"); totVs.appendChild(g.target ? pill(pct >= g.target ? `+${fmt1(pct - g.target)}` : fmt1(pct - g.target), pct >= g.target ? "good" : "warn", `Goal ${g.target}%`) : h("span", "am-muted", "no goal"));
    tot.append(h("td", "", "Total"), h("td", "", String(Math.round(got * 100) / 100)), h("td", "", String(Math.round(max * 100) / 100)), h("td", "", pct.toFixed(2) + "%"), totVs);
    body.appendChild(tot); table.appendChild(body);
    const wrap = h("div", "am-tablewrap"); wrap.appendChild(table); box.appendChild(wrap);
    const best = picked.slice().sort((a, b) => pctOf(b) - pctOf(a));
    box.appendChild(h("p", "muted-small", `${calcSeries}: ${got} out of ${max} = ${pct.toFixed(2)}% across ${picked.length} subject${picked.length === 1 ? "" : "s"}` +
      (picked.length > 1 ? `. Best ${best[0].subject} (${pctOf(best[0]).toFixed(1)}%), lowest ${best[best.length - 1].subject} (${pctOf(best[best.length - 1]).toFixed(1)}%).` : ".") +
      (rows.length > picked.length ? " A subject recorded twice in this series counts once (the latest)." : "") +
      (types.length > 1 ? ` This series mixes exam types (${types.join(", ")}).` : "")));
  }

  function renderHistory() {
    const box = $("tsHistory"); box.replaceChildren();
    if (!tests.length) { box.appendChild(h("p", "am-empty", "No tests yet. Log your first one above.")); return; }
    const list = [...tests].sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    list.slice(0, shown).forEach(t => box.appendChild(historyRow(t)));
    if (list.length > shown) { const more = h("button", "secondary am-more", `Show more (${list.length - shown} older)`); more.type = "button"; more.dataset.more = "1"; box.appendChild(more); }
  }
  function historyRow(t) {
    const row = h("div", "record-row"), details = h("div", "record-details"), p = pctOf(t);
    const meta = h("p", "", `${t.date}${t.examType ? " · " + t.examType : ""}${t.series && t.series !== t.name ? " · " + t.series : ""} · ${t.marks}/${t.max} · `);
    const score = h("span", "am-score", p.toFixed(1) + "%"); score.style.color = colourFor(p); meta.appendChild(score);
    details.append(h("strong", "", `${t.subject}${t.name ? " — " + t.name : ""}`), meta);
    if (t.notes) details.appendChild(h("p", "record-notes", t.notes));
    const acts = h("div", "record-actions");
    const ed = h("button", "secondary record-edit", "Edit"); ed.type = "button"; ed.dataset.edit = t.id;
    const del = h("button", "record-delete", "Delete"); del.type = "button"; del.dataset.del = t.id;
    acts.append(ed, del); row.append(details, acts);
    return row;
  }

  function renderTests() {
    if (!$("tsStats")) return;
    load();
    const sel = $("tsSubject"), keep = sel.value;
    sel.replaceChildren(); subjectOptions().forEach(s => sel.appendChild(new Option(s, s)));
    if (keep) sel.value = keep;
    const ty = $("tsType"), keepT = ty.value;
    if (!ty.options.length) { ty.appendChild(new Option("Not set", "")); TYPES.forEach(t => ty.appendChild(new Option(t, t))); }
    ty.value = keepT;
    const dl = $("tsSeriesList"); dl.replaceChildren(); [...new Set(tests.map(seriesOf).filter(Boolean))].forEach(x => dl.appendChild(new Option(x)));
    const sc = $("tsScope"), present = TYPES.filter(t => tests.some(x => x.examType === t));
    if (scope !== "ALL" && !present.includes(scope)) scope = "ALL";
    sc.replaceChildren(new Option("All tests", "ALL")); present.forEach(t => sc.appendChild(new Option(t, t))); sc.value = scope;
    const untyped = tests.filter(t => !t.examType).length;
    $("tsScopeNote").textContent = untyped && present.length ? `${untyped} test${untyped === 1 ? " has" : "s have"} no exam type and appear only under “All tests”. Edit a test to set it.` : "";
    const subs = bySubjectScoped();
    const safe = (n, f) => { try { f(); } catch (e) { console.error("APEX tests: " + n, e); } };
    safe("stats", () => renderStats(subs)); safe("bars", () => renderSubjectBars(subs)); safe("bands", renderBands);
    safe("trend", () => { renderTrendOptions(); renderTrend(); }); safe("table", () => renderTable(subs)); safe("insights", () => renderInsights(subs));
    safe("goals", renderGoals); safe("overall", () => renderOverall(subs)); safe("calc", renderCalc); safe("history", renderHistory);
    safe("search", () => { if (window.ApexSearch) ApexSearch.mount("tests"); });
    try { window.dispatchEvent(new CustomEvent("apex:tests-changed")); } catch (e) {}
  }

  function init() {
    const root = $("testsRoot");
    if (!root) return;
    buildShell(root);
    renderTests();
  }
  window.renderTests = renderTests;
  window.ApexTests = { list: () => (load(), tests.slice()), remove: removeTest, edit: editTest, historyRow: t => historyRow(t), pctOf, TYPES,
                       steadinessOf, trendOfScores, verdictFor, goalFor, loadGoals, insights: () => (load(), insightsFor(bySubjectScoped())), setScope: v => { scope = v; renderTests(); } };
  if (window.ApexBoot) ApexBoot.step("tests-page", init); else init();
})();
