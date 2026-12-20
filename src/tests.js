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

  const verdict = avg => avg >= 75 ? ["Strong", "good"] : avg >= 60 ? ["Solid", "ok"] : avg >= 40 ? ["Needs work", "warn"] : ["Critical", "bad"];
  const trendOf = d => d === null ? ["—", "flat"] : d >= 4 ? ["↑ +" + d.toFixed(1), "good"] : d <= -4 ? ["↓ " + d.toFixed(1), "bad"] : ["→ steady", "flat"];
  const steadiness = sd => sd === null ? ["—", "flat"] : sd <= 6 ? ["Consistent", "good"] : sd <= 12 ? ["Varies", "warn"] : ["Erratic", "bad"];
  const colourFor = pct => BANDS.find(b => pct >= b.min).colour;

  /* ---------- the written analysis ---------- */
  function insightsFor(subs) {
    const out = [];
    if (!subs.length) return out;
    const multi = subs.filter(x => x.n >= 2);
    if (multi.length) {
      const steady = [...multi].sort((a, b) => a.sd - b.sd)[0];
      out.push({ tone: "good", title: "Most consistent", text: `${steady.subject}. Your scores stay within about ±${steady.sd.toFixed(1)} points of a ${steady.avg.toFixed(0)}% average (${steady.n} tests).` });
      const wild = multi.filter(x => x.n >= 3).sort((a, b) => b.sd - a.sd)[0];
      if (wild && wild.sd >= 10 && wild !== steady)
        out.push({ tone: "warn", title: "Least predictable", text: `${wild.subject} swings by about ±${wild.sd.toFixed(1)} points, from ${wild.worst.toFixed(0)}% to ${wild.best.toFixed(0)}%. You can clearly score well here, so the work is in protecting the low end.` });
    } else {
      out.push({ tone: "info", title: "Consistency", text: "Log at least two tests in a subject and APEX will measure how steady your scores are." });
    }
    const strongest = [...subs].sort((a, b) => b.avg - a.avg)[0];
    out.push({ tone: "good", title: "Strongest subject", text: `${strongest.subject} at ${strongest.avg.toFixed(1)}% average across ${strongest.n} test${strongest.n === 1 ? "" : "s"}.` });

    const needs = subs.filter(x => x.avg < 60 || (x.delta !== null && x.delta <= -4)).sort((a, b) => a.avg - b.avg);
    if (needs.length) {
      const bits = needs.slice(0, 3).map(x => {
        const why = [];
        if (x.avg < 60) why.push(`${x.avg.toFixed(0)}% average`);
        if (x.delta !== null && x.delta <= -4) why.push(`slipping ${Math.abs(x.delta).toFixed(1)} points`);
        return `${x.subject} (${why.join(", ")})`;
      });
      out.push({ tone: "bad", title: "Needs improvement", text: bits.join(" · ") });
    } else {
      out.push({ tone: "good", title: "Needs improvement", text: "Nothing is below 60% and nothing is slipping. Keep the same pattern." });
    }
    const rising = subs.filter(x => x.delta !== null && x.delta >= 4).sort((a, b) => b.delta - a.delta);
    if (rising.length)
      out.push({ tone: "good", title: "Improving", text: rising.slice(0, 3).map(x => `${x.subject} (+${x.delta.toFixed(1)} points lately)`).join(" · ") });
    return out;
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
            <label for="tsDate">Date</label><input id="tsDate" type="date"/>
            <label for="tsMarks">Marks obtained</label><input id="tsMarks" type="number" min="0" step="0.5" inputmode="decimal" placeholder="e.g. 38"/>
            <label for="tsMax">Out of</label><input id="tsMax" type="number" min="1" step="0.5" inputmode="decimal" value="100"/>
            <label for="tsNotes">Notes (optional)</label><textarea id="tsNotes" placeholder="What went well? What cost you marks?"></textarea>
            <button id="tsSave" type="button">Save test</button>
            <p class="am-msg" id="tsMsg" role="status"></p>
          </div>
        </div>
      </section>
      <section class="section">
        <h2>Test Analytics</h2>
        <p class="subtitle">Where you are strong, where you are steady, and where to put the next hour.</p>
        <div class="stats-grid am-stats" id="tsStats"></div>
        <div class="am-grid">
          <div class="card am-chart"><h3>Average by subject</h3><div id="tsSubjectBars"></div></div>
          <div class="card am-chart"><h3>Grade spread</h3><div id="tsBands"></div></div>
          <div class="card am-chart wide">
            <div class="am-chart-head"><h3>Score trend</h3><select id="tsTrendSubject" aria-label="Subject for the trend chart"></select></div>
            <div id="tsTrend"></div>
          </div>
          <div class="card am-chart wide"><h3>Subject breakdown</h3><div class="am-tablewrap" id="tsTable"></div></div>
          <div class="card am-chart wide"><h3>What the numbers say</h3><div id="tsInsights"></div></div>
        </div>
      </section>
      <section class="section">
        <h2>Test History</h2>
        <div class="card"><div id="tsHistory"></div></div>
      </section>`;
    $("tsDate").value = C.today();
    $("tsSave").addEventListener("click", saveTest);
    $("tsTrendSubject").addEventListener("change", e => { trendSubject = e.target.value; renderTrend(); });
    $("tsHistory").addEventListener("click", e => {
      const del = e.target.closest("[data-del]"); if (del) removeTest(del.dataset.del);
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
    tests.push({
      id: "ts-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      subject, name, date, marks, max, notes, createdAt: new Date().toISOString()
    });
    if (!persist()) { tests.pop(); msg.textContent = "Could not save this test."; return; }
    msg.textContent = `Saved: ${subject}, ${marks}/${max} (${(marks / max * 100).toFixed(1)}%).`;
    $("tsName").value = ""; $("tsMarks").value = ""; $("tsNotes").value = "";
    renderTests();
  }
  function removeTest(id) {
    tests = tests.filter(t => t.id !== id);
    persist(); renderTests();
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
    const overall = tests.length ? mean(tests.map(pctOf)) : null;
    const ranked = [...subs].sort((a, b) => b.avg - a.avg);
    const best = ranked[0], worst = ranked.length > 1 ? ranked[ranked.length - 1] : null;
    const timeCard = statCard("Time in tests", fmtTime(testMinutes()), "from the Study logger");
    timeCard.querySelector("strong").classList.add("am-test-colour");
    box.append(
      statCard("Tests logged", String(tests.length)),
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
    const counts = BANDS.map(() => 0);
    tests.forEach(t => { const p = pctOf(t); counts[BANDS.findIndex(b => p >= b.min)]++; });
    C.donut($("tsBands"),
      BANDS.map((b, i) => ({ label: b.label, value: counts[i], colour: b.colour, display: String(counts[i]) })),
      { big: String(tests.length), small: tests.length === 1 ? "Test" : "Tests" }, "No tests logged yet.");
  }
  function renderTrendOptions() {
    const sel = $("tsTrendSubject"), subjects = [...new Set(tests.map(t => t.subject))];
    if (trendSubject !== "ALL" && !subjects.includes(trendSubject)) trendSubject = "ALL";
    sel.replaceChildren(new Option("All subjects", "ALL"));
    subjects.forEach(s => sel.appendChild(new Option(s, s)));
    sel.value = trendSubject;
  }
  function renderTrend() {
    const list = tests.filter(t => trendSubject === "ALL" || t.subject === trendSubject)
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    C.line($("tsTrend"),
      list.map(t => ({ label: C.shortDate(t.date), value: pctOf(t), title: `${t.subject}${t.name ? " · " + t.name : ""}: ${t.marks}/${t.max} (${pctOf(t).toFixed(1)}%) on ${t.date}` })),
      { yMin: 0, yMax: 100, yFormat: v => v + "%", refLines: [{ value: 60 }], aria: "Test scores over time", emptyMessage: "No tests logged yet." });
  }
  function pill(text, tone) { return h("span", "am-pill " + tone, text); }
  function renderTable(subs) {
    const box = $("tsTable"); box.replaceChildren();
    if (!subs.length) { box.appendChild(h("p", "am-empty", "No tests logged yet.")); return; }
    const table = h("table", "am-table"), head = h("tr");
    ["Subject", "Tests", "Average", "Best", "Lowest", "Steadiness", "Trend", "Verdict"].forEach(t => head.appendChild(h("th", "", t)));
    table.appendChild(h("thead")).appendChild(head);
    const body = h("tbody");
    [...subs].sort((a, b) => b.avg - a.avg).forEach(x => {
      const tr = h("tr"), [vText, vTone] = verdict(x.avg), [tText, tTone] = trendOf(x.delta), [sText, sTone] = steadiness(x.sd);
      const steadyCell = h("td"); steadyCell.append(...(x.sd === null ? [h("span", "am-muted", "needs 2+ tests")] : [pill(sText, sTone), h("span", "am-muted", " ±" + x.sd.toFixed(1))]));
      const trendCell = h("td"); trendCell.appendChild(x.delta === null ? h("span", "am-muted", "needs 2+ tests") : pill(tText, tTone));
      const verdictCell = h("td"); verdictCell.appendChild(pill(vText, vTone));
      tr.append(h("td", "am-strong", x.subject), h("td", "", String(x.n)), h("td", "", x.avg.toFixed(1) + "%"),
        h("td", "", x.best.toFixed(0) + "%"), h("td", "", x.worst.toFixed(0) + "%"), steadyCell, trendCell, verdictCell);
      body.appendChild(tr);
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
  function renderHistory() {
    const box = $("tsHistory"); box.replaceChildren();
    if (!tests.length) { box.appendChild(h("p", "am-empty", "No tests yet. Log your first one above.")); return; }
    const list = [...tests].sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    list.slice(0, shown).forEach(t => {
      const row = h("div", "record-row"), details = h("div", "record-details"), p = pctOf(t);
      const meta = h("p", "", `${t.date} · ${t.marks}/${t.max} · `);
      const score = h("span", "am-score", p.toFixed(1) + "%"); score.style.color = colourFor(p); meta.appendChild(score);
      details.append(h("strong", "", `${t.subject}${t.name ? " — " + t.name : ""}`), meta);
      if (t.notes) details.appendChild(h("p", "record-notes", t.notes));
      const del = h("button", "record-delete", "Delete"); del.type = "button"; del.dataset.del = t.id;
      row.append(details, del); box.appendChild(row);
    });
    if (list.length > shown) { const more = h("button", "secondary am-more", `Show more (${list.length - shown} older)`); more.type = "button"; more.dataset.more = "1"; box.appendChild(more); }
  }

  function renderTests() {
    if (!$("tsStats")) return;
    load();
    const sel = $("tsSubject"), keep = sel.value;
    sel.replaceChildren(); subjectOptions().forEach(s => sel.appendChild(new Option(s, s)));
    if (keep) sel.value = keep;
    const subs = bySubject();
    renderStats(subs); renderSubjectBars(subs); renderBands(); renderTrendOptions(); renderTrend();
    renderTable(subs); renderInsights(subs); renderHistory();
  }

  function init() {
    const root = $("testsRoot");
    if (!root) return;
    buildShell(root);
    renderTests();
  }
  window.renderTests = renderTests;
  if (window.ApexBoot) ApexBoot.step("tests-page", init); else init();
})();
