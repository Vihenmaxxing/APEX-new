/* ==========================================
   APEX 5.6 — ADVANCED ANALYTICS (unlockable)

   Basic analytics stay free on every page. These modules add deeper views,
   built only from the player's own records:
     analytics-training-load   weekly training days, streaks, rest, load change
     analytics-strength        per-exercise trends and personal records
     analytics-endurance       weekly distance, pace trend, best efforts
     analytics-football        position minutes and ratings, match v training
     analytics-study           study-type mix, best weekdays, consistency
   Each unlocks by buying it in the Apex Store or by a milestone. Locked
   modules show what they contain and how to unlock them.
   ========================================== */
(() => {
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const owns = id => !!(window.ApexProgression && ApexProgression.owns(id));
  const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const parse = k => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || "")); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; };
  const monday = d => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
  const weekOf = k => { const d = parse(k); return d ? dayKey(monday(d)) : null; };
  const lastWeeks = n => { const out = [], m = monday(new Date()); for (let i = n - 1; i >= 0; i--) { const x = new Date(m); x.setDate(x.getDate() - 7 * i); out.push(dayKey(x)); } return out; };
  const short = k => { const d = parse(k); return d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : k; };
  const fits = () => { try { return Array.isArray(fit) ? fit : []; } catch (e) { return []; } };
  const studies = () => { try { return Array.isArray(studyRecords) ? studyRecords : []; } catch (e) { return []; } };
  const TRAIN = new Set(["strength", "endurance", "football", "other"]);

  function bars(values, labels, opts = {}) {
    const max = Math.max(1, ...values), box = h("div", "adv-bars");
    box.setAttribute("role", "img"); box.setAttribute("aria-label", opts.label || "Bar chart");
    values.forEach((v, i) => {
      const col = h("div"), track = h("span", "adv-col"), bar = h("i", opts.cls ? opts.cls(i) : "");
      bar.style.height = Math.max(2, v / max * 100) + "%"; bar.title = `${labels[i]}: ${opts.fmt ? opts.fmt(v) : v}`;
      track.appendChild(bar); col.append(track, h("small", "", labels[i])); box.appendChild(col);
    });
    return box;
  }
  function kpis(list) { const g = h("div", "adv-kpis"); list.forEach(([v, l]) => { const d = h("div"); d.append(h("b", "", String(v)), h("span", "", l)); g.appendChild(d); }); return g; }
  function table(head, rows) {
    const wrap = h("div", "adv-wrap"), t = h("table", "adv-table"), tr = h("tr");
    head.forEach(x => tr.appendChild(h("th", "", x))); t.appendChild(tr);
    rows.forEach(r => { const row = h("tr"); r.forEach(x => row.appendChild(h("td", "", String(x)))); t.appendChild(row); });
    wrap.appendChild(t); return wrap;
  }
  function moduleCard(title) { const c = h("div", "card adv-module"); c.appendChild(h("h3", "", title)); return c; }

  /* ---------- locked preview ---------- */
  const MODULES = [
    { id: "analytics-training-load", title: "Training load & consistency", points: ["Training days per week for the last 12 weeks, with rest days", "Your streak of weeks with 3+ training days", "This week compared with your usual week, with a warning before a big jump"], render: trainingLoad },
    { id: "analytics-strength", title: "Strength progress", points: ["Reps per session for each exercise over time", "Your best set for every exercise, with the date", "How often you train each exercise"], render: strength },
    { id: "analytics-endurance", title: "Endurance insights", points: ["Kilometres per week for runs and rides", "Pace trend over your last runs", "Longest and fastest efforts"], render: endurance },
    { id: "analytics-football", title: "Football insights", points: ["Minutes and average rating for each position", "Match versus training: time and rating", "Your rating trend over recent sessions"], render: football }
  ];
  function locked(m) {
    const card = h("div", "adv-locked");
    card.appendChild(h("h4", "", "🔒 " + m.title));
    const ul = h("ul"); m.points.forEach(p => ul.appendChild(h("li", "", p))); card.appendChild(ul);
    const d = window.ApexProgression && ApexProgression.data();
    const ms = d && d.milestones && d.milestones.find(x => x.unlocks === m.id);
    const how = h("p", "muted-small");
    how.textContent = ms ? `Unlock it in the Apex Store, or free with the “${ms.title}” milestone (${Math.round(Math.min(ms.value, ms.target) / ms.target * 100)}% there).`
                         : "Unlock it in the Apex Store or with a milestone. Sign in to see your progress.";
    card.appendChild(how);
    const go = h("button", "secondary", "Open the Apex Store"); go.type = "button";
    go.addEventListener("click", () => { apexOpenPage("rewards"); if (window.ApexProgression) ApexProgression.showTab("store"); });
    card.appendChild(go);
    return card;
  }

  /* ---------- modules ---------- */
  function trainingLoad(root) {
    const weeks = lastWeeks(12), train = {}, rest = {};
    fits().forEach(r => { const w = weekOf(r.date); if (!w) return; const set = TRAIN.has(r.kind) ? train : r.kind === "rest" ? rest : null; if (set) (set[w] = set[w] || new Set()).add(r.date); });
    const tdays = weeks.map(w => (train[w] || new Set()).size), rdays = weeks.map(w => (rest[w] || new Set()).size);
    let streak = 0; for (let i = weeks.length - 1; i >= 0; i--) { if (tdays[i] >= 3) streak++; else if (i === weeks.length - 1) continue; else break; }
    const sessions = w => fits().filter(r => TRAIN.has(r.kind) && weekOf(r.date) === w).length;
    const thisWeek = sessions(weeks[11]), usual = [7, 8, 9, 10].map(i => sessions(weeks[i])).reduce((a, b2) => a + b2, 0) / 4;
    const c = moduleCard("Training load & consistency");
    c.appendChild(kpis([[tdays[11], "training days this week"], [streak, "weeks in a row with 3+ days"], [rdays.reduce((a, x) => a + x, 0), "rest days logged (12 weeks)"], [usual ? usual.toFixed(1) : "—", "sessions in a usual week"]]));
    c.appendChild(bars(tdays, weeks.map(short), { label: "Training days per week, last 12 weeks", fmt: v => `${v} days` }));
    if (usual >= 1 && thisWeek > usual * 1.5) c.appendChild(h("p", "adv-warn", `This week has ${thisWeek} sessions against a usual ${usual.toFixed(1)}. Sudden jumps in training load are a common cause of injury; build up gradually and keep rest days.`));
    else if (usual >= 1) c.appendChild(h("p", "muted-small", `This week: ${thisWeek} session${thisWeek === 1 ? "" : "s"} against a usual ${usual.toFixed(1)}. Steady increases are the safest way to improve.`));
    else c.appendChild(h("p", "muted-small", "Log a few weeks of training to compare this week with your usual week."));
    root.appendChild(c);
  }
  function strength(root) {
    const by = {};
    fits().filter(r => r.kind === "strength" && r.exercise).forEach(r => (by[r.exercise] = by[r.exercise] || []).push(r));
    const c = moduleCard("Strength progress");
    const names = Object.keys(by).sort((a, z) => by[z].length - by[a].length);
    if (!names.length) { c.appendChild(h("p", "empty-state", "Log strength sessions to see progress.")); root.appendChild(c); return; }
    const rows = names.map(n => {
      const list = by[n].slice().sort((a, z) => String(a.date).localeCompare(String(z.date)));
      let best = 0, bestDate = "";
      list.forEach(r => (r.sets || []).forEach(s => { if (Number(s) > best) { best = Number(s); bestDate = r.date; } }));
      const first = Number(list[0].totalReps) || 0, last = Number(list[list.length - 1].totalReps) || 0;
      const change = list.length > 1 && first ? `${last >= first ? "+" : ""}${Math.round((last - first) / first * 100)}%` : "—";
      return [n, list.length, `${best} (${short(bestDate)})`, change];
    });
    c.appendChild(table(["Exercise", "Sessions", "Best set", "Reps per session, first → latest"], rows));
    const top = names[0], recent = by[top].slice().sort((a, z) => String(a.date).localeCompare(String(z.date))).slice(-12);
    c.appendChild(h("p", "muted-small", `${top}: total reps in each of your last ${recent.length} sessions`));
    c.appendChild(bars(recent.map(r => Number(r.totalReps) || 0), recent.map(r => short(r.date)), { label: `${top} reps per session` }));
    root.appendChild(c);
  }
  function endurance(root) {
    const weeks = lastWeeks(12), c = moduleCard("Endurance insights");
    const all = fits().filter(r => r.kind === "endurance" && Number(r.distance) > 0 && Number(r.minutes) > 0);
    if (!all.length) { c.appendChild(h("p", "empty-state", "Log runs or rides to see endurance insights.")); root.appendChild(c); return; }
    ["Running", "Cycling"].forEach(type => {
      const list = all.filter(r => r.activity === type).sort((a, z) => String(a.date).localeCompare(String(z.date)));
      if (!list.length) return;
      const km = weeks.map(w => list.filter(r => weekOf(r.date) === w).reduce((a, r) => a + Number(r.distance), 0));
      const pace = r => Number(r.minutes) / Number(r.distance);
      const fmtPace = p => `${Math.floor(p)}:${String(Math.round(p % 1 * 60)).padStart(2, "0")}/km`;
      const longest = list.reduce((a, r) => Number(r.distance) > Number(a.distance) ? r : a, list[0]);
      const fastest = list.filter(r => Number(r.distance) >= (type === "Running" ? 3 : 10)).reduce((a, r) => !a || pace(r) < pace(a) ? r : a, null);
      c.appendChild(h("p", "rw-status", type));
      c.appendChild(kpis([[`${km[11].toFixed(1)} km`, "this week"], [`${(km.reduce((a, x) => a + x, 0) / 12).toFixed(1)} km`, "weekly average (12 weeks)"],
                          [`${Number(longest.distance)} km`, `longest (${short(longest.date)})`], [fastest ? fmtPace(pace(fastest)) : "—", type === "Running" ? "fastest pace, 3 km+" : "fastest pace, 10 km+"]]));
      c.appendChild(bars(km, weeks.map(short), { label: `${type} km per week`, fmt: v => `${v.toFixed(1)} km` }));
      const recent = list.slice(-10);
      if (recent.length >= 3) {
        const p = recent.map(pace), firstHalf = p.slice(0, Math.floor(p.length / 2)), secondHalf = p.slice(Math.floor(p.length / 2));
        const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
        const diff = avg(secondHalf) - avg(firstHalf);
        c.appendChild(h("p", "muted-small", `Pace over your last ${recent.length} ${type.toLowerCase()} sessions: ${diff < -0.05 ? "getting faster" : diff > 0.05 ? "a little slower" : "steady"} (${fmtPace(avg(firstHalf))} → ${fmtPace(avg(secondHalf))}).`));
      }
    });
    root.appendChild(c);
  }
  function football(root) {
    const c = moduleCard("Football insights");
    const all = fits().filter(r => r.kind === "football");
    if (!all.length) { c.appendChild(h("p", "empty-state", "Log football sessions to see insights.")); root.appendChild(c); return; }
    const by = {};
    all.forEach(r => { const p = r.position || "No position"; const x = by[p] = by[p] || { m: 0, n: 0, rs: [] }; x.m += Number(r.minutes) || 0; x.n++; if (r.rating) x.rs.push(Number(r.rating)); });
    const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : "—";
    c.appendChild(table(["Position", "Minutes", "Sessions", "Average rating"],
      Object.entries(by).sort((a, z) => z[1].m - a[1].m).map(([p, x]) => [p, x.m, x.n, avg(x.rs)])));
    const split = s => all.filter(r => (r.session || "") === s);
    const m = split("Match"), t = split("Training");
    c.appendChild(kpis([[m.length, "matches"], [avg(m.filter(r => r.rating).map(r => +r.rating)), "average match rating"],
                        [t.length, "training sessions"], [avg(t.filter(r => r.rating).map(r => +r.rating)), "average training rating"]]));
    const rated = all.filter(r => r.rating).sort((a, z) => String(a.date).localeCompare(String(z.date))).slice(-12);
    if (rated.length >= 2) { c.appendChild(h("p", "muted-small", "Rating in your last sessions")); c.appendChild(bars(rated.map(r => +r.rating), rated.map(r => short(r.date)), { label: "Session ratings" })); }
    root.appendChild(c);
  }

  /* Fitness → ADVANCED tab */
  window.renderAdvancedFitness = function (panel) {
    panel.appendChild(h("p", "muted-small", "Deeper analytics built from your own records. Basic analytics on the other tabs are always free."));
    MODULES.forEach(m => { if (owns(m.id)) { try { m.render(panel); } catch (e) { console.error(e); panel.appendChild(h("p", "empty-state", "This view could not be drawn.")); } } else panel.appendChild(locked(m)); });
  };

  /* Study → Study insights (below the existing analytics) */
  function renderStudyInsights() {
    const box = document.getElementById("studyInsights"); if (!box) return;
    box.replaceChildren();
    const meta = { id: "analytics-study", title: "Study insights", points: ["The mix of study types for each subject", "Your best days of the week for studying", "A 28-day consistency score and your average session length"] };
    if (!owns(meta.id)) { box.appendChild(locked(meta)); return; }
    const recs = studies().filter(r => String(r.type || "").toLowerCase() !== "test" && Number(r.minutes) > 0);
    const c = moduleCard("Study insights");
    if (!recs.length) { c.appendChild(h("p", "empty-state", "Log study sessions to see insights.")); box.appendChild(c); return; }
    const today = parse(dayKey(new Date())), from = new Date(today); from.setDate(from.getDate() - 27);
    const days28 = new Set(recs.filter(r => { const d = parse(r.date); return d && d >= from && d <= today; }).map(r => r.date)).size;
    const avgLen = Math.round(recs.reduce((a, r) => a + Number(r.minutes), 0) / recs.length);
    c.appendChild(kpis([[`${Math.round(days28 / 28 * 100)}%`, `consistency: studied on ${days28} of the last 28 days`], [`${avgLen} min`, "average session"]]));
    const wd = [0, 0, 0, 0, 0, 0, 0], wn = [0, 0, 0, 0, 0, 0, 0];
    const daysSeen = {};
    recs.forEach(r => { const d = parse(r.date); if (!d) return; const i = (d.getDay() + 6) % 7; wd[i] += Number(r.minutes); daysSeen[r.date] = i; });
    Object.values(daysSeen).forEach(i => wn[i]++);
    const perDay = wd.map((m, i) => wn[i] ? Math.round(m / wn[i]) : 0);
    c.appendChild(h("p", "muted-small", "Average minutes on the days you studied, by weekday"));
    c.appendChild(bars(perDay, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], { label: "Average study minutes by weekday", fmt: v => `${v} min` }));
    const types = [...new Set(recs.map(r => r.type || "Learning"))].sort();
    const subj = {};
    recs.forEach(r => { const s = subj[r.subject] = subj[r.subject] || { total: 0 }; s.total += Number(r.minutes); s[r.type || "Learning"] = (s[r.type || "Learning"] || 0) + Number(r.minutes); });
    c.appendChild(table(["Subject", ...types], Object.entries(subj).sort((a, z) => z[1].total - a[1].total)
      .map(([n, s]) => [n, ...types.map(t => s[t] ? `${Math.round(s[t] / s.total * 100)}%` : "—")])));
    box.appendChild(c);
  }
  window.renderStudyInsights = renderStudyInsights;
  const ra = window.renderAnalytics;
  if (typeof ra === "function") window.renderAnalytics = function () { const r = ra.apply(this, arguments); try { renderStudyInsights(); } catch (e) { console.error(e); } return r; };
  window.addEventListener("apex:synced", () => { try { renderStudyInsights(); } catch (e) {} });
  window.ApexAdvanced = { MODULES, renderStudyInsights };
  try { renderStudyInsights(); } catch (e) {}
})();
