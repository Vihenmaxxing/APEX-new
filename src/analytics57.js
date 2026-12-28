/* ==========================================
   APEX 5.7 — ANALYTICS

   Everything here is computed from your own records each time the page is
   drawn: nothing is stored, so edits and deletions show at once. Where there
   is too little data for a figure to mean anything, it says what it needs
   instead of showing a number. Comparisons between periods compare like
   with like (the same number of days into each period).
   ========================================== */
(() => {
  const D = window.ApexData, C = window.ApexCharts;
  if (!D || !C) { console.error("APEX analytics: data or charts missing"); return; }
  const $ = id => document.getElementById(id);
  const h = C.h;
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const PALETTE = ["#3678ff", "#ef3340", "#35cf88", "#a78bfa", "#ffb547", "#43d9e8", "#f15bb5", "#a8dadc", "#8ab4ff", "#f4a261"];
  const r1 = x => Math.round(x * 10) / 10;
  const hrs = m => `${r1(m / 60).toLocaleString("en-IN")} h`;
  const pct = (a, z) => (z ? Math.round(a / z * 100) : 0);
  let tab = "study", period = "90";

  /* ---------- periods ---------- */
  const today = () => D.today();
  function periodStart() { if (period === "all") return "0000-01-01"; return D.addDays(today(), -(Number(period) - 1)); }
  const inPeriod = k => k >= periodStart() && k <= today();
  const periodLabel = () => ({ "30": "last 30 days", "90": "last 90 days", "365": "last 12 months", all: "all time" })[period];
  function daysInPeriod(firstKey) {
    const start = period === "all" ? (firstKey || today()) : periodStart();
    return Math.max(1, Math.round((D.parse(today()) - D.parse(start)) / 86400000) + 1);
  }
  const lastMonths = n => { const out = []; const d = new Date(); d.setDate(1); for (let i = n - 1; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`); } return out; };
  const lastWeeks = n => { const out = []; const m = D.mondayOf(today()); for (let i = n - 1; i >= 0; i--) out.push(D.addDays(m, -7 * i)); return out; };
  const lastDays = n => { const out = []; for (let i = n - 1; i >= 0; i--) out.push(D.addDays(today(), -i)); return out; };
  const monthLabel = m => `${MO[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

  /* ---------- building blocks ---------- */
  function stat(label, value, sub, tone) { const c = h("div", "card stat-card"); c.append(h("p", "", label), h("strong", "", value)); if (sub) c.appendChild(h("small", "", sub)); if (tone) c.dataset.tone = tone; return c; }
  function stats(list) { const g = h("div", "stats-grid am-stats an-stats"); list.forEach(x => g.appendChild(x)); return g; }
  function chart(title, draw, opts = {}) {
    const card = h("div", "card am-chart" + (opts.wide ? " wide" : ""));
    card.appendChild(h("h3", "", title));
    if (opts.note) card.appendChild(h("p", "muted-small", opts.note));
    const box = h("div"); card.appendChild(box);
    try { draw(box); } catch (e) { console.error(e); box.appendChild(h("p", "am-empty", "This chart could not be drawn.")); }
    return card;
  }
  function list(title, rows, opts = {}) {
    const card = h("div", "card am-chart" + (opts.wide ? " wide" : ""));
    card.appendChild(h("h3", "", title));
    if (!rows.length) { card.appendChild(h("p", "am-empty", opts.empty || "Nothing to show yet.")); return card; }
    const ul = h("ul", "an-list");
    rows.forEach(([k, v, tone]) => { const li = h("li"); li.append(h("span", "", k), h("strong", tone ? "an-" + tone : "", v)); ul.appendChild(li); });
    card.appendChild(ul); return card;
  }
  function table(title, head, rows, opts = {}) {
    const card = h("div", "card am-chart" + (opts.wide === false ? "" : " wide"));
    card.appendChild(h("h3", "", title));
    if (opts.note) card.appendChild(h("p", "muted-small", opts.note));
    if (!rows.length) { card.appendChild(h("p", "am-empty", opts.empty || "Nothing to show yet.")); return card; }
    const t = h("table", "am-table"), tr = h("tr"); head.forEach(x => tr.appendChild(h("th", "", x)));
    t.appendChild(h("thead")).appendChild(tr);
    const body = h("tbody"); rows.forEach(r => { const row = h("tr"); r.forEach((c, i) => row.appendChild(h("td", i === 0 ? "am-strong" : "", c))); body.appendChild(row); });
    t.appendChild(body); const wrap = h("div", "am-tablewrap"); wrap.appendChild(t); card.appendChild(wrap); return card;
  }
  const grid = (...cards) => { const g = h("div", "am-grid"); cards.forEach(c => g.appendChild(c)); return g; };
  const section = (title, sub) => { const s = h("section", "section an-section"); s.appendChild(h("h2", "", title)); if (sub) s.appendChild(h("p", "subtitle", sub)); return s; };
  /* This period so far against the same number of days of the one before. */
  function compareRow(label, nowVal, prevVal, fmt) {
    if (!prevVal && !nowVal) return [label, "no data yet"];
    if (!prevVal) return [label, `${fmt(nowVal)} (nothing in the same days before)`];
    const d = (nowVal - prevVal) / prevVal * 100;
    return [label, `${fmt(nowVal)} vs ${fmt(prevVal)} (${d >= 0 ? "+" : ""}${Math.round(d)}%)`, d >= 5 ? "good" : d <= -5 ? "bad" : ""];
  }

  /* ==================================================================
     STUDY
     ================================================================== */
  function studyTab(root) {
    const all = D.study(), st = all.filter(r => !r.isTest), sp = st.filter(r => inPeriod(r.date));
    if (!st.length) { root.appendChild(h("p", "am-empty an-empty", "No study records yet. Log sessions on the Study page and they appear here.")); return; }
    const byDay = new Map(); st.forEach(r => byDay.set(r.date, (byDay.get(r.date) || 0) + r.minutes));
    const days = new Set([...byDay.keys()].filter(k => byDay.get(k) > 0));
    const pDays = [...days].filter(inPeriod);
    const total = st.reduce((s, r) => s + r.minutes, 0), pTotal = sp.reduce((s, r) => s + r.minutes, 0);
    const first = st.map(r => r.date).sort()[0], span = daysInPeriod(first);
    const chapters = D.chapters(), pCh = chapters.filter(c => inPeriod(c.date));
    root.appendChild(stats([
      stat("Total study time", hrs(total), `${st.length} sessions since ${first}`),
      stat(`Study time, ${periodLabel()}`, hrs(pTotal), `${sp.length} sessions`),
      stat("Average per study day", pDays.length ? hrs(pTotal / pDays.length) : "—", `${pDays.length} days with study`),
      stat("Average per calendar day", hrs(pTotal / span), `over ${span} days`),
      stat("Consistency", `${pct(pDays.length, span)}%`, `studied on ${pDays.length} of ${span} days`),
      stat("Average session", sp.length ? `${Math.round(pTotal / sp.length)} min` : "—"),
      stat("Current streak", `${D.streak(days, days.has(today()) ? today() : D.addDays(today(), -1))} days`, "days in a row with study"),
      stat("Longest streak", `${D.longestStreak(days)} days`),
      stat("Chapters finished", String(pCh.length), `${chapters.length} in total`)
    ]));
    const dayKeys = lastDays(30), weeks = lastWeeks(12), months = lastMonths(12);
    root.appendChild(grid(
      chart("Daily study, last 30 days", box => C.columns(box, dayKeys.map(k => ({ label: k.slice(8), value: r1((byDay.get(k) || 0) / 60), title: `${k}: ${hrs(byDay.get(k) || 0)}` })), { yFormat: v => v + "h", labelEvery: 3, aria: "Daily study hours" }), { wide: true }),
      chart("Weekly hours, last 12 weeks", box => C.columns(box, weeks.map(w => { const m = st.filter(r => r.date >= w && r.date <= D.addDays(w, 6)).reduce((s, r) => s + r.minutes, 0); return { label: w.slice(5), value: r1(m / 60), title: `Week of ${w}: ${hrs(m)}` }; }), { yFormat: v => v + "h", aria: "Weekly study hours" })),
      chart("Monthly hours, last 12 months", box => C.columns(box, months.map(m => { const x = st.filter(r => D.monthOf(r.date) === m).reduce((s, r) => s + r.minutes, 0); return { label: monthLabel(m), value: r1(x / 60), title: `${monthLabel(m)}: ${hrs(x)}` }; }), { yFormat: v => v + "h", aria: "Monthly study hours", labelEvery: 2 }))
    ));
    const bySub = new Map(); sp.forEach(r => bySub.set(r.subject, (bySub.get(r.subject) || 0) + r.minutes));
    const byType = new Map(); sp.forEach(r => byType.set(r.type, (byType.get(r.type) || 0) + r.minutes));
    const subs = [...bySub.entries()].sort((a, z) => z[1] - a[1]);
    const learn = byType.get("Learning") || 0, rev = byType.get("Revision") || 0, other = pTotal - learn - rev;
    root.appendChild(grid(
      chart(`By subject, ${periodLabel()}`, box => C.bars(box, subs.map(([s, m], i) => ({ label: s, value: m, display: `${hrs(m)} · ${pct(m, pTotal)}%`, colour: PALETTE[i % PALETTE.length], title: `${s}: ${hrs(m)}` })), "No study in this period.")),
      chart(`By study type, ${periodLabel()}`, box => C.donut(box, [...byType.entries()].sort((a, z) => z[1] - a[1]).map(([t, m], i) => ({ label: t, value: m, colour: PALETTE[i % PALETTE.length], display: `${pct(m, pTotal)}%` })), { big: hrs(pTotal), small: "studied" }, "No study in this period."),
        { note: pTotal ? `Learning ${pct(learn, pTotal)}% · Revision ${pct(rev, pTotal)}% · other types ${pct(other, pTotal)}%${learn && rev ? ` · ${r1(learn / rev)} hours of learning for every hour of revision` : ""}` : "" })
    ));
    /* Weekday pattern: the average over every such weekday in the period. */
    const wdTotals = [0, 0, 0, 0, 0, 0, 0], wdCount = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < Math.min(span, 3650); i++) { const k = D.addDays(today(), -i); const wd = (D.parse(k).getDay() + 6) % 7; wdCount[wd]++; wdTotals[wd] += byDay.get(k) || 0; }
    const now = new Date(), dom = now.getDate(), mThis = D.monthOf(today()), mPrev = lastMonths(2)[0];
    const sumBetween = (a, z) => st.filter(r => r.date >= a && r.date <= z).reduce((s, r) => s + r.minutes, 0);
    const wkStart = D.mondayOf(today()), dow = (now.getDay() + 6) % 7;
    const prevDom = Math.min(dom, D.monthDays(mPrev));
    const best = (keyFn) => { const m = new Map(); st.forEach(r => { const k = keyFn(r.date); m.set(k, (m.get(k) || 0) + r.minutes); }); return [...m.entries()].sort((a, z) => z[1] - a[1])[0]; };
    const bd = best(k => k), bw = best(k => D.mondayOf(k)), bm = best(k => D.monthOf(k));
    root.appendChild(grid(
      chart("Average by weekday", box => C.columns(box, WD.map((w, i) => ({ label: w, value: wdCount[i] ? Math.round(wdTotals[i] / wdCount[i]) : 0, title: `${w}: ${wdCount[i] ? Math.round(wdTotals[i] / wdCount[i]) : 0} min on average (${wdCount[i]} ${w}s)` })), { yFormat: v => v + "m", aria: "Average minutes by weekday" }), { note: `Average minutes on each weekday over the ${periodLabel()}.` }),
      list("Comparisons, like for like", [
        compareRow(`This week (${dow + 1} day${dow ? "s" : ""}) vs last week`, sumBetween(wkStart, today()), sumBetween(D.addDays(wkStart, -7), D.addDays(wkStart, dow - 7)), hrs),
        compareRow(`This month (${dom} days) vs last month`, sumBetween(`${mThis}-01`, today()), sumBetween(`${mPrev}-01`, `${mPrev}-${String(prevDom).padStart(2, "0")}`), hrs),
        compareRow("Last 30 days vs the 30 before", sumBetween(D.addDays(today(), -29), today()), sumBetween(D.addDays(today(), -59), D.addDays(today(), -30)), hrs),
        ["Best day ever", bd ? `${hrs(bd[1])} on ${bd[0]}` : "—"], ["Best week", bw ? `${hrs(bw[1])}, week of ${bw[0]}` : "—"], ["Best month", bm ? `${hrs(bm[1])} in ${monthLabel(bm[0])}` : "—"]
      ])
    ));
    /* Subject progress: hours, sessions, chapters and the study-type mix. */
    const subjects = [...new Set(st.map(r => r.subject))];
    root.appendChild(table("Subject progress, all time", ["Subject", "Hours", "Sessions", "Chapters finished", "Learning", "Revision", "Practice / papers", `Hours, ${periodLabel()}`],
      subjects.map(s => { const rs = st.filter(r => r.subject === s), m = rs.reduce((a, r) => a + r.minutes, 0); const t = n => pct(rs.filter(r => r.type === n).reduce((a, r) => a + r.minutes, 0), m) + "%";
        return [s, hrs(m), String(rs.length), String(chapters.filter(c => D.norm(c.subject) === D.norm(s)).length), t("Learning"), t("Revision"),
                pct(rs.filter(r => !["Learning", "Revision"].includes(r.type)).reduce((a, r) => a + r.minutes, 0), m) + "%", hrs(sp.filter(r => r.subject === s).reduce((a, r) => a + r.minutes, 0))]; })
        .sort((a, z) => parseFloat(z[1]) - parseFloat(a[1]))));
    /* Targets: daily and monthly, from the Home screen. */
    const H = window.ApexHome, rows = [];
    if (H) {
      const ds = lastDays(30).filter(k => H.targetsOn(k).length);
      if (ds.length) { const full = ds.filter(k => H.targetsOn(k).every(t => H.statusOf(t, k).done)).length; rows.push(["Days with every daily target done (last 30)", `${full} of ${ds.length} (${pct(full, ds.length)}%)`, full / ds.length >= .7 ? "good" : ""]); }
      const ms = (window.ApexStore ? ApexStore.read("apexMonthlyTargets", []) : []) || [];
      ms.filter(m => m && m.id < D.monthOf(today())).sort((a, z) => z.id.localeCompare(a.id)).slice(0, 6).forEach(m => {
        const a = H.monthActuals(m.id), checks = [];
        if (m.totalHours) checks.push(a.minutes >= m.totalHours * 60); if (m.sessions) checks.push(a.sessions >= m.sessions); if (m.chapters) checks.push(a.chapters >= m.chapters);
        Object.entries(m.subjects || {}).forEach(([s, t]) => { const x = a.subjects[s] || { minutes: 0, chapters: 0 }; if (t.hours) checks.push(x.minutes >= t.hours * 60); if (t.chapters) checks.push(x.chapters >= t.chapters); });
        if (checks.length) rows.push([`Monthly targets, ${monthLabel(m.id)}`, `${checks.filter(Boolean).length} of ${checks.length} met`, checks.every(Boolean) ? "good" : ""]);
      });
    }
    root.appendChild(grid(list("Targets", rows, { empty: "Set daily or monthly study targets on Home to see how often you meet them." })));
  }

  /* ==================================================================
     TESTS
     ================================================================== */
  function testsTab(root) {
    const T = window.ApexTests, all = D.tests(), tp = all.filter(t => inPeriod(t.date));
    if (!all.length) { root.appendChild(h("p", "am-empty an-empty", "No tests recorded yet. Record them on the Tests page.")); return; }
    const avg = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
    const ordered = all.slice().sort((a, z) => a.date.localeCompare(z.date));
    const hi = ordered.slice().sort((a, z) => z.pct - a.pct)[0], lo = ordered.slice().sort((a, z) => a.pct - z.pct)[0];
    const goalHits = all.map(t => { const g = T ? T.goalFor(t.subject, t.examType || null) : {}; return g.target ? t.pct >= g.target : null; }).filter(x => x !== null);
    root.appendChild(stats([
      stat("Tests recorded", String(all.length), `${tp.length} in the ${periodLabel()}`),
      stat("Overall average", `${r1(avg(all.map(t => t.pct)))}%`, tp.length ? `${r1(avg(tp.map(t => t.pct)))}% in the ${periodLabel()}` : ""),
      stat("Highest", `${r1(hi.pct)}%`, `${hi.subject}${hi.name ? " · " + hi.name : ""}, ${hi.date}`),
      stat("Lowest", `${r1(lo.pct)}%`, `${lo.subject}${lo.name ? " · " + lo.name : ""}, ${lo.date}`),
      stat("Goals met", goalHits.length ? `${pct(goalHits.filter(Boolean).length, goalHits.length)}%` : "—", goalHits.length ? `${goalHits.filter(Boolean).length} of ${goalHits.length} tests with a goal` : "set goals on the Tests page")
    ]));
    const subjects = [...new Set(all.map(t => t.subject))];
    root.appendChild(table("By subject", ["Subject", "Tests", "Average", "Best", "Lowest", "Steadiness", "Trend", "Verdict"],
      subjects.map(s => { const sc = ordered.filter(t => t.subject === s).map(t => t.pct); const st = T ? T.steadinessOf(sc) : {}, tr = T ? T.trendOfScores(sc) : {}, v = T ? T.verdictFor(s, sc, "ALL") : {};
        return [s, String(sc.length), `${r1(avg(sc))}%`, `${r1(Math.max(...sc))}%`, `${r1(Math.min(...sc))}%`, st.label || "—", tr.slope !== null && tr.slope !== undefined ? `${tr.label} (${tr.slope >= 0 ? "+" : ""}${r1(tr.slope)}/test)` : tr.label || "—", v.label || "—"]; })
        .sort((a, z) => parseFloat(z[2]) - parseFloat(a[2])), { note: "Across all exam types. The Tests page can compare one exam type at a time." }));
    const types = [...new Set(all.map(t => t.examType || "No type"))];
    const series = [...new Set(ordered.map(t => t.series || t.name).filter(Boolean))];
    const seriesRows = series.map(sname => { const rs = ordered.filter(t => (t.series || t.name) === sname); const bySub = new Map(); rs.forEach(t => bySub.set(t.subject, t)); const p = [...bySub.values()];
      const g = p.reduce((s, t) => s + t.marks, 0), m = p.reduce((s, t) => s + t.max, 0); return { sname, date: rs[rs.length - 1].date, pctv: m ? g / m * 100 : 0, n: p.length, g, m }; })
      .filter(x => x.n >= 2).sort((a, z) => a.date.localeCompare(z.date));
    root.appendChild(grid(
      chart("Average by exam type", box => C.bars(box, types.map((t, i) => { const sc = all.filter(x => (x.examType || "No type") === t).map(x => x.pct); return { label: t, value: avg(sc), display: `${r1(avg(sc))}% · ${sc.length} tests`, colour: PALETTE[i % PALETTE.length] }; }), "No tests yet."),
        { note: types.length > 1 ? "Different exam types are harder or easier, so compare a subject within one type." : "" }),
      chart("Series totals over time", box => C.line(box, seriesRows.map(x => ({ label: x.sname.slice(0, 10), value: x.pctv, title: `${x.sname}: ${x.g}/${x.m} = ${r1(x.pctv)}% over ${x.n} subjects` })), { yMin: 0, yMax: 100, yFormat: v => v + "%", aria: "Series totals", emptyMessage: "Needs a series with at least 2 subjects (set Exam series on the Tests page)." }))
    ));
    const monthsT = lastMonths(12).filter(m => all.some(t => D.monthOf(t.date) === m));
    root.appendChild(grid(
      chart("Monthly average", box => C.line(box, monthsT.map(m => { const sc = all.filter(t => D.monthOf(t.date) === m).map(t => t.pct); return { label: monthLabel(m), value: avg(sc), title: `${monthLabel(m)}: ${r1(avg(sc))}% over ${sc.length} tests` }; }), { yMin: 0, yMax: 100, yFormat: v => v + "%", aria: "Monthly test average", emptyMessage: "No tests in the last 12 months." }), { wide: true })
    ));
  }

  /* ==================================================================
     FITNESS
     ================================================================== */
  function fitnessTab(root) {
    const all = D.fitness(), work = all.filter(r => r.kind !== "rest"), wp = work.filter(r => inPeriod(r.date));
    if (!all.length) { root.appendChild(h("p", "am-empty an-empty", "No fitness records yet. Log them on the Fitness page.")); return; }
    const tDays = new Set(work.map(r => r.date)), pDays = [...tDays].filter(inPeriod), rest = all.filter(r => r.kind === "rest" && inPeriod(r.date)).length;
    const first = all.map(r => r.date).sort()[0], span = daysInPeriod(first);
    const weeks = lastWeeks(12), wDays = weeks.map(w => [...tDays].filter(k => k >= w && k <= D.addDays(w, 6)).length);
    root.appendChild(stats([
      stat("Workouts", String(work.length), `${wp.length} in the ${periodLabel()}`),
      stat("Training days", String(pDays.length), `of ${span} days (${pct(pDays.length, span)}%)`),
      stat("Per week", r1(pDays.length / Math.max(1, span / 7)).toString(), "training days, on average"),
      stat("Rest days logged", String(rest), periodLabel()),
      stat("Current streak", `${D.streak(tDays, tDays.has(today()) ? today() : D.addDays(today(), -1))} days`, "days in a row with training"),
      stat("Weeks with 3+ days", `${wDays.filter(x => x >= 3).length} of 12`, "the last 12 weeks")
    ]));
    root.appendChild(grid(
      chart("Training days per week", box => C.columns(box, weeks.map((w, i) => ({ label: w.slice(5), value: wDays[i], title: `Week of ${w}: ${wDays[i]} training days` })), { aria: "Training days per week" })),
      chart("Workouts per month", box => C.columns(box, lastMonths(12).map(m => { const n = work.filter(r => D.monthOf(r.date) === m).length; return { label: monthLabel(m), value: n, title: `${monthLabel(m)}: ${n} workouts` }; }), { aria: "Workouts per month", labelEvery: 2 }))
    ));
    /* Strength: per exercise. Best set and first → latest best set. */
    const strength = all.filter(r => r.kind === "strength" && Array.isArray(r.sets));
    const exercises = [...new Set(strength.map(r => r.exercise))];
    const exRows = exercises.map(ex => { const rs = strength.filter(r => r.exercise === ex).sort((a, z) => a.date.localeCompare(z.date));
      const bestSet = r => Math.max(0, ...r.sets.map(Number).filter(Number.isFinite)); const best = rs.reduce((m, r) => (bestSet(r) > bestSet(m) ? r : m), rs[0]);
      return { ex, rs, best, bestSet, row: [ex, String(rs.length), `${bestSet(best)} reps (${best.date})`, `${bestSet(rs[0])} → ${bestSet(rs[rs.length - 1])}`, String(rs.reduce((s, r) => s + (Number(r.totalReps) || 0), 0)), rs[rs.length - 1].date] }; })
      .sort((a, z) => z.rs.length - a.rs.length);
    root.appendChild(table("Strength by exercise", ["Exercise", "Sessions", "Best set", "First → latest best set", "Total reps", "Last done"], exRows.map(x => x.row), { empty: "No strength sessions yet." }));
    const featured = exRows.filter(x => /pull|push|chin|dip/i.test(x.ex) && x.rs.length >= 2).slice(0, 2);
    if (featured.length) root.appendChild(grid(...featured.map(x => chart(`${x.ex}: best set per session`, box => C.line(box, x.rs.slice(-20).map(r => ({ label: C.shortDate(r.date), value: x.bestSet(r), title: `${r.date}: best set ${x.bestSet(r)}, ${r.totalReps} total` })),
      { yMin: 0, yMax: Math.max(5, Math.ceil(Math.max(...x.rs.map(x.bestSet)) * 1.2)), yFormat: v => String(v), aria: `${x.ex} progression` })))));
    /* Endurance. */
    const end = all.filter(r => r.kind === "endurance" && Number(r.distance) > 0 && Number(r.minutes) > 0);
    const endRows = ["Running", "Cycling"].map(a => { const rs = end.filter(r => r.activity === a); if (!rs.length) return null;
      const km = rs.reduce((s, r) => s + Number(r.distance), 0), longest = rs.reduce((m, r) => (Number(r.distance) > Number(m.distance) ? r : m)), fastest = rs.reduce((m, r) => (r.minutes / r.distance < m.minutes / m.distance ? r : m));
      const pace = r => { const p = r.minutes / r.distance; return `${Math.floor(p)}:${String(Math.round((p % 1) * 60)).padStart(2, "0")} /km`; };
      return [a, String(rs.length), `${r1(km)} km`, `${r1(Number(longest.distance))} km (${longest.date})`, `${pace(fastest)} (${fastest.date})`, `${r1(rs.filter(r => inPeriod(r.date)).reduce((s, r) => s + Number(r.distance), 0))} km`]; }).filter(Boolean);
    root.appendChild(table("Running and cycling", ["Activity", "Sessions", "Total distance", "Longest", "Fastest pace", `Distance, ${periodLabel()}`], endRows, { empty: "No runs or rides yet." }));
    if (end.length) root.appendChild(grid(chart("Distance per month", box => C.columns(box, lastMonths(12).map(m => { const km = end.filter(r => D.monthOf(r.date) === m).reduce((s, r) => s + Number(r.distance), 0); return { label: monthLabel(m), value: r1(km), title: `${monthLabel(m)}: ${r1(km)} km` }; }), { yFormat: v => v + "km", aria: "Distance per month", labelEvery: 2 }), { wide: true })));
    const foot = all.filter(r => r.kind === "football");
    if (foot.length) {
      const rated = foot.filter(r => Number(r.rating) > 0), mins = foot.reduce((s, r) => s + (Number(r.minutes) || 0), 0);
      root.appendChild(grid(list("Football", [["Sessions", String(foot.length)], ["Minutes played", String(mins)], ["Matches / training", `${foot.filter(r => /match/i.test(r.session || "")).length} / ${foot.filter(r => !/match/i.test(r.session || "")).length}`],
        ["Average rating", rated.length ? `${r1(rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length)} / 10 (${rated.length} rated)` : "no ratings yet"]])));
    }
    /* This period against the one before, same length. */
    const n = Number(period) || 90, cur = work.filter(r => r.date > D.addDays(today(), -n) && r.date <= today()).length, prev = work.filter(r => r.date > D.addDays(today(), -2 * n) && r.date <= D.addDays(today(), -n)).length;
    root.appendChild(grid(list("Comparison", [compareRow(`Workouts, last ${n} days vs the ${n} before`, cur, prev, x => String(x))])));
  }

  /* ==================================================================
     HABITS
     ================================================================== */
  function habitsTab(root) {
    const hs = D.habits(), logs = D.habitLogs();
    if (!hs.length) { root.appendChild(h("p", "am-empty an-empty", "No habits yet. Add them on the Habits page.")); return; }
    const done = id => new Set(logs.filter(l => l.habitId === id && l.completed).map(l => l.date));
    const startOf = x => { const s = x.createdAt && !isNaN(new Date(x.createdAt)) ? D.keyOf(new Date(x.createdAt)) : today(); const d = [...done(x.id)].sort()[0]; return d && d < s ? d : s; };
    const rate = (x, a, z) => { const s = startOf(x); const from = a > s ? a : s; if (from > z) return null; let n = 0, k = 0; for (let d = from; d <= z; d = D.addDays(d, 1)) { n++; if (done(x.id).has(d)) k++; } return { n, k, p: pct(k, n) }; };
    const pStart = period === "all" ? "0000-01-01" : periodStart();
    const rows = hs.map(x => {
      const dset = done(x.id), r = rate(x, pStart, today()), last30 = rate(x, D.addDays(today(), -29), today()), prev30 = rate(x, D.addDays(today(), -59), D.addDays(today(), -30));
      const missed = last30 ? last30.n - last30.k : 0;
      const trend = last30 && prev30 && prev30.n >= 14 ? last30.p - prev30.p : null;
      return { x, r, row: [x.name, r ? `${r.p}% (${r.k}/${r.n} days)` : "—", `${D.streak(dset, dset.has(today()) ? today() : D.addDays(today(), -1))} days`, `${D.longestStreak(dset)} days`, String(missed),
                           trend === null ? "needs 60 days" : `${trend >= 0 ? "+" : ""}${trend} points`] };
    });
    const overall = rows.map(r => r.r).filter(Boolean);
    const allK = overall.reduce((s, r) => s + r.k, 0), allN = overall.reduce((s, r) => s + r.n, 0);
    const wk = D.mondayOf(today()), dow = (new Date().getDay() + 6) % 7;
    const wkRate = (a, z) => { let k = 0, n = 0; hs.forEach(x => { const r = rate(x, a, z); if (r) { k += r.k; n += r.n; } }); return n ? pct(k, n) : null; };
    const thisW = wkRate(wk, today()), lastW = wkRate(D.addDays(wk, -7), D.addDays(wk, dow - 7));
    root.appendChild(stats([
      stat("Habits", String(hs.length)),
      stat(`Completion, ${periodLabel()}`, allN ? `${pct(allK, allN)}%` : "—", `${allK} of ${allN} habit-days`),
      stat("This week", thisW === null ? "—" : `${thisW}%`, lastW === null ? "" : `same days last week: ${lastW}%`),
      stat("Check-ins, all time", String(logs.filter(l => l.completed).length))
    ]));
    root.appendChild(table("Each habit", ["Habit", `Completion, ${periodLabel()}`, "Current streak", "Longest streak", "Missed, last 30 days", "Last 30 vs 30 before"], rows.map(r => r.row),
      { note: "Completion counts every day since the habit was created (or first ticked), so days you forgot to open APEX count as missed." }));
    root.appendChild(grid(chart("Monthly completion", box => C.columns(box, lastMonths(6).map(m => { let k = 0, n = 0; hs.forEach(x => { const last = m === D.monthOf(today()) ? today() : `${m}-${String(D.monthDays(m)).padStart(2, "0")}`; const r = rate(x, `${m}-01`, last); if (r) { k += r.k; n += r.n; } });
      return { label: monthLabel(m), value: n ? pct(k, n) : 0, title: n ? `${monthLabel(m)}: ${pct(k, n)}% (${k}/${n})` : `${monthLabel(m)}: no habits yet` }; }), { yFormat: v => v + "%", aria: "Monthly habit completion" }), { wide: true })));
  }

  /* ==================================================================
     FINANCE
     ================================================================== */
  function financeTab(root) {
    const all = D.finance(), tp = all.filter(t => inPeriod(t.date));
    if (!all.length) { root.appendChild(h("p", "am-empty an-empty", "No finance entries yet. Add them on the Finance page.")); return; }
    const money = C.money, sum = xs => xs.reduce((s, t) => s + t.amount, 0);
    const out = tp.filter(t => t.kind === "out"), inn = tp.filter(t => t.kind === "in");
    const months = lastMonths(12), mOut = months.map(m => sum(all.filter(t => t.kind === "out" && D.monthOf(t.date) === m))), mIn = months.map(m => sum(all.filter(t => t.kind === "in" && D.monthOf(t.date) === m)));
    const activeMonths = months.filter((m, i) => mOut[i] || mIn[i]);
    const biggest = out.slice().sort((a, z) => z.amount - a.amount)[0];
    const savings = months.map((m, i) => (mIn[i] ? Math.round((mIn[i] - mOut[i]) / mIn[i] * 100) : null)).filter(x => x !== null);
    root.appendChild(stats([
      stat(`Money in, ${periodLabel()}`, money(sum(inn)), `${inn.length} entries`), stat(`Money out, ${periodLabel()}`, money(sum(out)), `${out.length} entries`),
      stat("Net", money(sum(inn) - sum(out)), "", sum(inn) >= sum(out) ? "good" : "bad"),
      stat("Average monthly spending", activeMonths.length ? money(mOut.reduce((s, x) => s + x, 0) / activeMonths.length) : "—", `over ${activeMonths.length} months with entries`),
      stat("Biggest expense", biggest ? money(biggest.amount) : "—", biggest ? `${biggest.category}, ${biggest.date}` : ""),
      stat("Kept of what came in", savings.length ? `${Math.round(savings.reduce((s, x) => s + x, 0) / savings.length)}%` : "—", savings.length ? `average over ${savings.length} months with money in` : "")
    ]));
    const cats = new Map(); out.forEach(t => cats.set(t.category, (cats.get(t.category) || 0) + t.amount));
    root.appendChild(grid(
      chart("Spending by category", box => C.bars(box, [...cats.entries()].sort((a, z) => z[1] - a[1]).map(([c, v], i) => ({ label: c, value: v, display: `${money(v)} · ${pct(v, sum(out))}%`, colour: PALETTE[i % PALETTE.length] })), "No spending in this period.")),
      chart("Money out per month", box => C.columns(box, months.map((m, i) => ({ label: monthLabel(m), value: Math.round(mOut[i]), title: `${monthLabel(m)}: out ${money(mOut[i])}, in ${money(mIn[i])}` })), { aria: "Money out per month", labelEvery: 2 }))
    ));
    const wd = [0, 0, 0, 0, 0, 0, 0]; out.forEach(t => { wd[(D.parse(t.date).getDay() + 6) % 7] += t.amount; });
    root.appendChild(grid(chart("Spending by weekday", box => C.columns(box, WD.map((w, i) => ({ label: w, value: Math.round(wd[i]), title: `${w}: ${money(wd[i])}` })), { aria: "Spending by weekday" }), { wide: true })));
  }

  /* ==================================================================
     TASKS
     ================================================================== */
  function tasksTab(root) {
    const ts = D.tasks();
    if (!ts.length) { root.appendChild(h("p", "am-empty an-empty", "No tasks yet.")); return; }
    const done = ts.filter(t => t.completed), dated = done.filter(t => D.DATE.test(t.doneDay || ""));
    const pd = dated.filter(t => inPeriod(t.doneDay));
    root.appendChild(stats([
      stat("Tasks", String(ts.length), `${done.length} completed, ${ts.length - done.length} open`),
      stat("Completion rate", `${pct(done.length, ts.length)}%`, "of the tasks on your list"),
      stat(`Completed, ${periodLabel()}`, String(pd.length), dated.length < done.length ? `${done.length - dated.length} completed before 5.7 have no date` : "")
    ]));
    root.appendChild(grid(chart("Tasks completed per day, last 30 days", box => C.columns(box, lastDays(30).map(k => { const n = dated.filter(t => t.doneDay === k).length; return { label: k.slice(8), value: n, title: `${k}: ${n} completed` }; }), { aria: "Tasks completed per day", labelEvery: 3 }), { wide: true, note: "Counts tasks by the day they were ticked off, recorded from 5.7 on." })));
  }

  /* ==================================================================
     PAGE
     ================================================================== */
  const TABS = [["study", "Study", studyTab], ["tests", "Tests", testsTab], ["fitness", "Fitness", fitnessTab], ["habits", "Habits", habitsTab], ["finance", "Finance", financeTab], ["tasks", "Tasks", tasksTab]];
  function render() {
    const root = $("anRoot"); if (!root) return;
    root.replaceChildren();
    const bar = h("div", "an-bar");
    const tabs = h("div", "rw-tabs an-tabs"); tabs.setAttribute("role", "tablist");
    TABS.forEach(([id, label]) => { const t = b(label, "secondary" + (tab === id ? " on" : ""), () => { tab = id; render(); }); t.setAttribute("role", "tab"); t.setAttribute("aria-selected", String(tab === id)); t.dataset.tab = id; tabs.appendChild(t); });
    const sel = h("select"); sel.id = "anPeriod"; sel.setAttribute("aria-label", "Period");
    [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"], ["all", "All time"]].forEach(([v, l]) => sel.appendChild(new Option(l, v)));
    sel.value = period; sel.addEventListener("change", () => { period = sel.value; render(); });
    bar.append(tabs, sel); root.appendChild(bar);
    const body = h("div", "an-body"); body.id = "anBody"; root.appendChild(body);
    try { TABS.find(x => x[0] === tab)[2](body); }
    catch (e) { console.error("APEX analytics", e); body.appendChild(h("p", "am-empty", "This view could not be drawn: " + (e.message || e))); }
  }
  (window.APEX_PAGE_HOOKS = window.APEX_PAGE_HOOKS || []).push(name => { if (name === "analytics") render(); });
  window.addEventListener("apex:synced", () => { const p = $("analyticsPage"); if (p && !p.hidden) render(); });
  window.ApexAnalytics = { render, show: (t, p) => { if (t) tab = t; if (p) period = p; render(); } };
})();
