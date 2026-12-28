/* ==========================================
   APEX 5.7 — ONE READ-ONLY VIEW OF YOUR RECORDS

   Daily and monthly targets, analytics and search all read the same records
   the sections already keep. Nothing here stores or copies data: every call
   reads the live lists (or storage, early in start-up), so an edit or a
   deletion anywhere shows up everywhere on the next read.

   Values are checked as they are read: a record without a valid date or a
   usable number is left out rather than counted as zero.
   ========================================== */
window.ApexData = (() => {
  const read = (k, f) => { try { return window.ApexStore ? ApexStore.read(k, f) : f; } catch (e) { return f; } };
  const arr = v => (Array.isArray(v) ? v : []);
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const pad = n => String(n).padStart(2, "0");
  const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => keyOf(new Date());
  const parse = k => { if (!DATE.test(k || "")) return null; const [y, m, d] = k.split("-").map(Number); const x = new Date(y, m - 1, d, 12); return x.getMonth() === m - 1 ? x : null; };
  const addDays = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const monthOf = k => String(k || "").slice(0, 7);
  const monthDays = m => { const [y, mo] = m.split("-").map(Number); return new Date(y, mo, 0).getDate(); };
  const mondayOf = k => { const d = parse(k); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return keyOf(d); };
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  /* The sections keep their lists in top-level variables (script.js). They
     are read directly (no eval: the Windows app's security policy forbids it). */
  const LIVE = {
    studyRecords: () => (typeof studyRecords !== "undefined" ? studyRecords : undefined),
    fit: () => (typeof fit !== "undefined" ? fit : undefined),
    habits: () => (typeof habits !== "undefined" ? habits : undefined),
    habitLogs: () => (typeof habitLogs !== "undefined" ? habitLogs : undefined),
    tasks: () => (typeof tasks !== "undefined" ? tasks : undefined)
  };
  function live(name) { try { return LIVE[name](); } catch (e) { return undefined; } }

  /* Study: every record with a real date and minutes. Tests logged as study
     sessions are kept, marked isTest, because the sections treat them apart. */
  function study() {
    const src = live("studyRecords");
    return arr(src !== undefined ? src : read("apexStudyRecords", []))
      .filter(r => r && DATE.test(r.date || "") && num(r.minutes) !== null && Number(r.minutes) >= 0)
      .map(r => ({ ...r, minutes: Number(r.minutes), subject: String(r.subject || "Other"), chapter: String(r.chapter || ""),
                   type: String(r.type || "Learning"), isTest: String(r.type || "").trim().toLowerCase() === "test" }));
  }
  function tests() {
    return arr(read("apexTestScores", []))
      .filter(t => t && DATE.test(t.date || "") && num(t.marks) !== null && Number(t.max) > 0 && Number(t.marks) >= 0)
      .map(t => ({ ...t, marks: Number(t.marks), max: Number(t.max), pct: Number(t.marks) / Number(t.max) * 100,
                   subject: String(t.subject || "Other"), name: String(t.name || ""), examType: String(t.examType || ""), series: String(t.series || "") }));
  }
  function fitness() {
    const src = live("fit");
    return arr(src !== undefined ? src : read("apexFitnessRecords", [])).filter(r => r && DATE.test(r.date || ""));
  }
  function getHabits() { const src = live("habits"); return arr(src !== undefined ? src : read("apexHabits", [])).filter(h => h && h.id); }
  function getHabitLogs() { const src = live("habitLogs"); return arr(src !== undefined ? src : read("apexHabitLogs", [])).filter(l => l && l.habitId && DATE.test(l.date || "")); }
  function getTasks() { const src = live("tasks"); return arr(src !== undefined ? src : read("apexTasks", [])).filter(t => t && typeof t.text === "string"); }
  function finance() {
    return arr(read("apexFinanceTx", [])).filter(t => t && DATE.test(t.date || "") && num(t.amount) !== null && Number(t.amount) > 0)
      .map(t => ({ ...t, amount: Number(t.amount), kind: t.kind === "in" ? "in" : "out", category: String(t.category || "Other") }));
  }

  /* Chapters finished, once per subject and chapter, on the first day they
     were marked. Two sources: the study record's own flag (5.7), and the XP
     history of the "I finished this chapter" box (every earlier version). */
  function chapters() {
    const subjects = subjectList();
    const bySubject = new Map(subjects.map(s => [norm(s), s]));
    const out = new Map();
    const add = (subject, chapter, date, source) => {
      const k = norm(subject) + "::" + norm(chapter);
      if (!norm(chapter) || !DATE.test(date || "")) return;
      const cur = out.get(k);
      if (!cur || date < cur.date) out.set(k, { subject, chapter, date, source });
    };
    study().filter(r => r.chapterDone).forEach(r => add(r.subject, r.chapter, r.date, "record"));
    arr(read("apexXPLedger", [])).forEach(e => {
      if (!e || typeof e.key !== "string" || !e.key.startsWith("chapter:")) return;
      const [s, c] = e.key.slice(8).split("::");
      const chapter = String(e.reason || "").replace(/^Chapter finished:\s*/, "") || c;
      add(bySubject.get(norm(s)) || s, chapter, e.day || String(e.at || "").slice(0, 10), "xp");
    });
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  function subjectList() {
    const sel = document.getElementById("studySubject");
    const list = sel ? [...sel.options].map(o => o.value).filter(Boolean) : [];
    const seen = new Set(list.map(norm));
    study().forEach(r => { if (!r.isTest && !seen.has(norm(r.subject))) { seen.add(norm(r.subject)); list.push(r.subject); } });
    return list;
  }

  /* Small statistics shared by the analytics, with honest handling of small
     samples: functions return null when there is not enough data. */
  const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  /* Least-squares slope per step; null with fewer than 3 points. */
  const slope = ys => {
    const n = ys.length; if (n < 3) return null;
    const mx = (n - 1) / 2, my = mean(ys);
    let num_ = 0, den = 0; ys.forEach((y, i) => { num_ += (i - mx) * (y - my); den += (i - mx) ** 2; });
    return den ? num_ / den : 0;
  };
  const streak = (daysSet, endKey) => { let n = 0, k = endKey; while (daysSet.has(k)) { n++; k = addDays(k, -1); } return n; };
  const longestStreak = daysSet => {
    const ds = [...daysSet].sort(); let best = 0, run = 0, prev = null;
    ds.forEach(k => { run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; });
    return best;
  };

  return { study, tests, fitness, habits: getHabits, habitLogs: getHabitLogs, tasks: getTasks, finance, chapters, subjectList,
           keyOf, today, parse, addDays, monthOf, monthDays, mondayOf, norm, mean, sd, slope, streak, longestStreak, DATE };
})();
