/* ==========================================
   APEX FINANCE — pocket money, balance and spending analysis
   Storage keys:
     apexFinanceTx        [ { id, kind:"in"|"out", amount, category, note, date, createdAt } ]
     apexFinanceSettings  { opening }   money you had before the first entry
   Balance = opening + money in − money out.
   "I currently have ₹X" simply recalculates `opening` so the balance equals X.
   Everything stays on this device, like the rest of APEX.
   ========================================== */
(() => {
  const TX_KEY = "apexFinanceTx", SET_KEY = "apexFinanceSettings";
  const C = window.ApexCharts;
  if (!C) { console.error("APEX finance: charts.js did not load."); return; }
  const h = C.h, money = C.money;
  const $ = id => document.getElementById(id);

  const OUT_CATS = ["Food & snacks", "Travel", "Games & apps", "Shopping", "Books & stationery", "Entertainment", "Friends & outings", "Other"];
  const IN_CATS = ["Pocket money", "Gift", "Earned", "Other"];
  const SMALL_PURCHASE = 100;           /* "small" spends, for the habit insight */
  const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  let tx = [], settings = { opening: 0 };
  let kind = "out", range = "month", shown = 30;

  const round2 = n => Math.round(n * 100) / 100;
  const sum = list => list.reduce((a, t) => a + t.amount, 0);

  function colourFor(category) {
    const i = OUT_CATS.indexOf(category);
    if (category === "Other") return "#7c8798";
    return C.PALETTE[(i >= 0 ? i : category.length) % C.PALETTE.length];
  }

  /* ---------- data ---------- */
  function load() {
    const raw = typeof readStorage === "function" ? readStorage(TX_KEY, []) : [];
    tx = (Array.isArray(raw) ? raw : [])
      .filter(t => t && (t.kind === "in" || t.kind === "out") && Number(t.amount) > 0 && C.parseKey(t.date))
      .map(t => ({ ...t, amount: Number(t.amount), category: String(t.category || "Other"), note: String(t.note || "") }));
    const s = typeof readStorage === "function" ? readStorage(SET_KEY, null) : null;
    settings = { opening: s && Number.isFinite(Number(s.opening)) ? Number(s.opening) : 0 };
  }
  const persistTx = () => typeof writeStorage === "function" ? writeStorage(TX_KEY, tx) : false;
  const persistSettings = () => typeof writeStorage === "function" ? writeStorage(SET_KEY, settings) : false;

  const totalIn = () => sum(tx.filter(t => t.kind === "in"));
  const totalOut = () => sum(tx.filter(t => t.kind === "out"));
  const balance = () => round2(settings.opening + totalIn() - totalOut());

  /* The period the analytics look at. */
  function bounds() {
    const end = C.today();
    let start;
    if (range === "week") start = C.addDays(end, -6);
    else if (range === "30") start = C.addDays(end, -29);
    else if (range === "month") start = end.slice(0, 8) + "01";
    else {
      const dates = tx.map(t => t.date).sort();
      start = dates.length && dates[0] < end ? dates[0] : end;
    }
    return { start, end, days: Math.max(1, C.dayDiff(start, end) + 1) };
  }
  const inRange = (t, b) => t.date >= b.start && t.date <= b.end;

  /* ---------- actions ---------- */
  function setBalance() {
    const msg = $("fnBalMsg"), raw = $("fnBalInput").value;
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) { msg.textContent = "Enter how much money you have right now (0 or more)."; return; }
    const before = settings.opening;
    settings.opening = round2(value - (totalIn() - totalOut()));
    if (!persistSettings()) { settings.opening = before; msg.textContent = "Could not save the balance."; return; }
    $("fnBalInput").value = "";
    msg.textContent = `Balance set to ${money(value)}. APEX adjusts it as you add money in and out.`;
    renderFinance();
  }
  function addTransaction() {
    const msg = $("fnMsg");
    const amount = round2(Number($("fnAmount").value)), category = $("fnCategory").value;
    const date = $("fnDate").value, note = $("fnNote").value.trim();
    if ($("fnAmount").value === "" || !Number.isFinite(amount) || amount <= 0) { msg.textContent = "Enter an amount greater than 0."; return; }
    if (amount > 10000000) { msg.textContent = "That amount looks too large. Check it."; return; }
    if (!date) { msg.textContent = "Select a date."; return; }
    tx.push({ id: "fx-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, amount, category, note, date, createdAt: new Date().toISOString() });
    if (!persistTx()) { tx.pop(); msg.textContent = "Could not save this entry."; return; }
    msg.textContent = kind === "out" ? `Saved: ${money(amount)} spent on ${category}.` : `Saved: ${money(amount)} received (${category}).`;
    $("fnAmount").value = ""; $("fnNote").value = "";
    renderFinance();
  }
  async function removeTransaction(id) {
    const t = tx.find(x => x.id === id); if (!t) return;
    const ok = await ApexDialog.confirm({ title: "Delete this entry?", danger: true, confirmLabel: "Delete entry",
      message: "Your balance and finance analytics are recalculated without it on every device. This cannot be undone.",
      record: { label: `${t.kind === "out" ? "Spent" : "Received"} ${money(t.amount)} · ${t.category}`, lines: [t.date, t.note] } });
    if (!ok) return;
    const before = tx;
    tx = tx.filter(x => x.id !== id);
    if (!persistTx()) { tx = before; ApexDialog.notify("Could not delete it. Nothing was changed.", "bad"); return; }
    renderFinance(); ApexDialog.notify("Entry deleted.", "ok");
  }
  function setKind(next) {
    kind = next;
    $("fnOut").classList.toggle("on", kind === "out");
    $("fnIn").classList.toggle("on", kind === "in");
    $("fnCategoryLabel").textContent = kind === "out" ? "What for" : "Where from";
    const sel = $("fnCategory"); sel.replaceChildren();
    (kind === "out" ? OUT_CATS : IN_CATS).forEach(c => sel.appendChild(new Option(c, c)));
    $("fnSave").textContent = kind === "out" ? "Save spending" : "Save money in";
  }

  /* ---------- export (5.6) ----------
     Both formats are built from the same validated list and saved with a
     download link, i.e. to the device. No network request is involved. */
  const FIN_FORMAT = "apex-finance", FIN_SCHEMA = 1;
  const isDateKey = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !!C.parseKey(d);

  function fnv1a(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }
  /* The exact fields written for each entry, in a fixed order. */
  function exportRecord(t) {
    return { id: String(t.id), kind: t.kind, amount: round2(Number(t.amount)), category: String(t.category || "Other"),
             note: String(t.note || ""), date: t.date, createdAt: t.createdAt || null };
  }
  function sortedForExport() {
    return [...tx].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  }

  function buildJsonExport() {
    load();
    const transactions = sortedForExport().map(exportRecord);
    const moneyIn = round2(sum(transactions.filter(t => t.kind === "in"))), moneyOut = round2(sum(transactions.filter(t => t.kind === "out")));
    const body = { settings: { opening: round2(settings.opening) }, transactions };
    const text = JSON.stringify(body);
    let tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
    return {
      format: FIN_FORMAT, schemaVersion: FIN_SCHEMA,
      appVersion: typeof APEX_APP_VERSION !== "undefined" ? APEX_APP_VERSION : "5.6",
      exportedAt: new Date().toISOString(), exportedDay: C.today(), timezone: tz, currency: "INR",
      summary: {
        transactions: transactions.length, moneyIn, moneyOut,
        balance: round2(settings.opening + moneyIn - moneyOut),
        firstDate: transactions.length ? transactions[0].date : null,
        lastDate: transactions.length ? transactions[transactions.length - 1].date : null
      },
      categories: { out: OUT_CATS.slice(), in: IN_CATS.slice() },
      ...body,
      integrity: { algorithm: "fnv1a-32", value: fnv1a(text), length: text.length }
    };
  }

  /* Checks a finance export (one just built, or a file read back later for a
     restore). Returns { ok, problems, warnings }. */
  function validateFinanceExport(doc) {
    const problems = [], warnings = [];
    if (!doc || typeof doc !== "object") return { ok: false, problems: ["Not a JSON object."], warnings };
    if (doc.format !== FIN_FORMAT) problems.push("Missing the apex-finance format marker.");
    if (!Number.isInteger(doc.schemaVersion) || doc.schemaVersion < 1) problems.push("No readable schema version.");
    else if (doc.schemaVersion > FIN_SCHEMA) problems.push(`Schema version ${doc.schemaVersion} is newer than this APEX understands (${FIN_SCHEMA}).`);
    if (!doc.settings || !Number.isFinite(Number(doc.settings.opening))) problems.push("The opening balance is missing or not a number.");
    if (!Array.isArray(doc.transactions)) problems.push("The transaction list is missing.");
    else {
      const ids = new Set();
      doc.transactions.forEach((t, i) => {
        const where = `Entry ${i + 1}`;
        if (!t || typeof t !== "object") { problems.push(`${where} is not an object.`); return; }
        if (t.kind !== "in" && t.kind !== "out") problems.push(`${where}: type must be "in" or "out".`);
        if (!Number.isFinite(t.amount) || t.amount <= 0) problems.push(`${where}: amount must be a number above 0.`);
        if (!isDateKey(t.date)) problems.push(`${where}: date must be YYYY-MM-DD.`);
        if (typeof t.category !== "string" || !t.category) problems.push(`${where}: category missing.`);
        if (!t.id) problems.push(`${where}: id missing.`);
        else if (ids.has(t.id)) problems.push(`${where}: duplicate id ${t.id}.`);
        else ids.add(t.id);
      });
      if (doc.summary && doc.summary.transactions !== doc.transactions.length) problems.push("The entry count does not match the summary.");
      if (doc.summary && Number.isFinite(Number(doc.settings && doc.settings.opening))) {
        const i = round2(sum(doc.transactions.filter(t => t && t.kind === "in"))), o = round2(sum(doc.transactions.filter(t => t && t.kind === "out")));
        if (round2(Number(doc.settings.opening) + i - o) !== doc.summary.balance) problems.push("The balance does not match the entries.");
      }
    }
    if (doc.integrity && doc.integrity.algorithm === "fnv1a-32") {
      const text = JSON.stringify({ settings: doc.settings, transactions: doc.transactions });
      if (fnv1a(text) !== doc.integrity.value) warnings.push("Integrity check does not match: the file was changed after export.");
    } else warnings.push("No integrity check.");
    return { ok: !problems.length, problems, warnings };
  }

  /* RFC 4180. Text that a spreadsheet would run as a formula (= + - @ and
     tab/CR at the start) is prefixed with an apostrophe. */
  function csvCell(value, isText) {
    let v = value === null || value === undefined ? "" : String(value);
    if (isText && /^[=+\-@\t\r]/.test(v)) v = "'" + v;
    return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }
  function buildCsvExport() {
    load();
    const header = ["Date", "Type", "Category", "Amount", "Signed amount", "Note"];
    const rows = sortedForExport().map(t => {
      const amount = round2(Number(t.amount));
      return [t.date, t.kind === "in" ? "Money in" : "Money out", t.category, amount.toFixed(2),
              (t.kind === "in" ? amount : -amount).toFixed(2), t.note || ""];
    });
    /* A UTF-8 byte order mark so Excel reads ₹ and non-English notes correctly. */
    /* Columns 2, 3 and 5 (type, category, note) are free text; the others are dates and numbers. */
    const TEXT = [false, true, true, false, false, true];
    return "\uFEFF" + [header.map(h => csvCell(h, false)).join(","), ...rows.map(r => r.map((c, i) => csvCell(c, TEXT[i])).join(","))].join("\r\n") + "\r\n";
  }

  function saveLocally(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = filename; link.rel = "noopener";
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  function runExport(format) {
    const msg = $("fnExportMsg");
    try {
      if (format === "json") {
        const doc = buildJsonExport();
        const text = JSON.stringify(doc, null, 2);
        /* Validate what will actually be written: the serialised text, read back. */
        const check = validateFinanceExport(JSON.parse(text));
        if (!check.ok) { msg.textContent = "Export stopped — the data did not pass its own check: " + check.problems.slice(0, 3).join(" "); return null; }
        const name = `apex-finance-${C.today()}.json`;
        saveLocally(name, text, "application/json");
        msg.textContent = `Saved ${name} to this device: ${doc.summary.transactions} entries, balance ${money(doc.summary.balance)}.`;
        return { name, doc };
      }
      if (!tx.length && (load(), !tx.length)) { msg.textContent = "There are no entries to export yet."; return null; }
      const text = buildCsvExport(), name = `apex-finance-${C.today()}.csv`;
      saveLocally(name, text, "text/csv;charset=utf-8");
      msg.textContent = `Saved ${name} to this device: ${tx.length} rows.`;
      return { name, text };
    } catch (e) {
      console.error("APEX finance export:", e);
      msg.textContent = "The export failed. Nothing was saved. " + (e && e.message ? e.message : "");
      return null;
    }
  }

  /* ---------- page shell, built once ---------- */
  function buildShell(root) {
    root.innerHTML = `
      <section class="section am-first">
        <h2>Money Right Now</h2>
        <div class="card am-balance">
          <p class="am-balance-label">Current balance</p>
          <strong class="am-balance-value" id="fnBalance">₹0</strong>
          <p class="am-muted" id="fnBalanceSub"></p>
          <div class="am-inline">
            <input id="fnBalInput" type="number" min="0" step="0.01" inputmode="decimal" placeholder="I have ₹ … right now" aria-label="Money you have right now"/>
            <button id="fnBalSet" type="button">Set balance</button>
          </div>
          <p class="am-msg" id="fnBalMsg" role="status">Type what you actually have in hand right now. From then on, APEX keeps it updated as you log money in and out.</p>
        </div>
      </section>
      <section class="section">
        <h2>Add Money In or Out</h2>
        <div class="card">
          <div class="am-form">
            <label>Type</label>
            <div class="am-seg"><button id="fnOut" type="button" class="secondary on">Money out</button><button id="fnIn" type="button" class="secondary">Money in</button></div>
            <label for="fnAmount">Amount (₹)</label><input id="fnAmount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="e.g. 120"/>
            <label for="fnCategory" id="fnCategoryLabel">What for</label><select id="fnCategory"></select>
            <label for="fnDate">Date</label><input id="fnDate" type="date"/>
            <label for="fnNote">Note (optional)</label><input id="fnNote" maxlength="80" placeholder="e.g. Vada pav with friends"/>
            <button id="fnSave" type="button">Save spending</button>
            <p class="am-msg" id="fnMsg" role="status"></p>
          </div>
        </div>
      </section>
      <section class="section">
        <div class="am-section-head">
          <div><h2>Spending Analysis</h2><p class="subtitle">Where it goes, how often, and when.</p></div>
          <select id="fnRange" aria-label="Period to analyse">
            <option value="month">This month</option><option value="week">Last 7 days</option><option value="30">Last 30 days</option><option value="all">All time</option>
          </select>
        </div>
        <div class="stats-grid am-stats" id="fnStats"></div>
        <div class="am-grid">
          <div class="card am-chart"><h3>Where it goes</h3><div id="fnCatBars"></div></div>
          <div class="card am-chart"><h3>Share of spending</h3><div id="fnDonut"></div></div>
          <div class="card am-chart wide"><h3>Daily spending · last 30 days</h3><div id="fnDaily"></div></div>
          <div class="card am-chart"><h3>Spending by weekday</h3><div id="fnWeekday"></div></div>
          <div class="card am-chart"><h3>What the numbers say</h3><div id="fnInsights"></div></div>
          <div class="card am-chart wide"><h3>How often you spend, by category</h3><div class="am-tablewrap" id="fnFreq"></div></div>
        </div>
      </section>
      <section class="section">
        <h2>Export</h2>
        <p class="subtitle">Saved as a file on this device only. Exports are never uploaded anywhere.</p>
        <div class="am-export">
          <div class="card am-export-card">
            <h3>Full backup (JSON)</h3>
            <p class="am-muted">Every finance entry and your opening balance, in a versioned file APEX can check and restore from. Use this to keep a copy of your finance data.</p>
            <button id="fnExportJson" type="button">Export JSON backup</button>
          </div>
          <div class="card am-export-card">
            <h3>Spreadsheet (CSV)</h3>
            <p class="am-muted">One row per entry with date, type, category and amount. Opens in Excel, Google Sheets or Numbers.</p>
            <button id="fnExportCsv" class="secondary" type="button">Export CSV</button>
          </div>
        </div>
        <p class="am-msg" id="fnExportMsg" role="status"></p>
      </section>
      <section class="section">
        <h2>History</h2>
        <div class="card"><div id="fnHistory"></div></div>
      </section>`;
    $("fnDate").value = C.today();
    setKind("out");
    $("fnOut").addEventListener("click", () => setKind("out"));
    $("fnIn").addEventListener("click", () => setKind("in"));
    $("fnSave").addEventListener("click", addTransaction);
    $("fnBalSet").addEventListener("click", setBalance);
    $("fnExportJson").addEventListener("click", () => runExport("json"));
    $("fnExportCsv").addEventListener("click", () => runExport("csv"));
    $("fnRange").addEventListener("change", e => { range = e.target.value; renderAnalysis(); });
    $("fnHistory").addEventListener("click", e => {
      const del = e.target.closest("[data-del]"); if (del) removeTransaction(del.dataset.del);
      if (e.target.closest("[data-more]")) { shown += 30; renderHistory(); }
    });
  }

  /* ---------- rendering ---------- */
  function statCard(label, value, sub) {
    const card = h("div", "card stat-card");
    card.append(h("p", "", label), h("strong", "", value));
    if (sub) card.appendChild(h("small", "", sub));
    return card;
  }
  function renderBalance() {
    const bal = balance(), node = $("fnBalance");
    node.textContent = money(bal);
    node.classList.toggle("am-money-out", bal < 0);
    $("fnBalanceSub").textContent = `${money(totalIn())} in · ${money(totalOut())} out, all time`;
  }

  function groupByCategory(list) {
    const map = new Map();
    list.forEach(t => {
      if (!map.has(t.category)) map.set(t.category, []);
      map.get(t.category).push(t);
    });
    return [...map.entries()].map(([category, items]) => ({ category, items, total: sum(items), count: items.length }))
      .sort((a, b) => b.total - a.total);
  }

  function renderAnalysis() {
    const b = bounds();
    const spend = tx.filter(t => t.kind === "out" && inRange(t, b));
    const income = tx.filter(t => t.kind === "in" && inRange(t, b));
    const spent = sum(spend), cats = groupByCategory(spend);
    const spendDays = new Set(spend.map(t => t.date)).size;
    const perDay = spent / b.days;

    /* stat cards */
    const stats = $("fnStats"); stats.replaceChildren();
    const top = cats[0];
    stats.append(
      statCard("Total spent", money(spent), `${spend.length} purchase${spend.length === 1 ? "" : "s"}`),
      statCard("Money in", money(sum(income))),
      statCard("Average per day", money(round2(perDay)), `over ${b.days} day${b.days === 1 ? "" : "s"}`),
      statCard("Spending days", `${spendDays} / ${b.days}`, b.days ? Math.round(spendDays / b.days * 100) + "% of days" : ""),
      statCard("Biggest category", top ? top.category : "—", top && spent ? Math.round(top.total / spent * 100) + "% of spending" : "")
    );

    /* where it goes */
    C.bars($("fnCatBars"), cats.map(c => ({
      label: c.category, value: c.total, colour: colourFor(c.category),
      display: `${money(c.total)} · ${Math.round(c.total / spent * 100)}%`
    })), "No spending in this period.");
    C.donut($("fnDonut"), cats.map(c => ({ label: c.category, value: c.total, colour: colourFor(c.category) })),
      { big: money(spent), small: "Spent" }, "No spending in this period.");

    /* last 30 days, whatever the period */
    const today = C.today(), perDate = new Map();
    tx.filter(t => t.kind === "out").forEach(t => perDate.set(t.date, (perDate.get(t.date) || 0) + t.amount));
    const days = [];
    for (let i = 29; i >= 0; i--) {
      const key = C.addDays(today, -i), v = round2(perDate.get(key) || 0);
      days.push({ label: C.shortDate(key), value: v, title: `${C.shortDate(key)}: ${money(v)}` });
    }
    C.columns($("fnDaily"), days, { labelEvery: 5, yFormat: v => "₹" + v, aria: "Spending per day, last 30 days" });

    /* weekday */
    const wk = DAY_NAMES.map((name, i) => ({ label: name, value: 0, count: 0, i }));
    spend.forEach(t => { const w = C.weekday(t.date); wk[w].value += t.amount; wk[w].count++; });
    wk.forEach(w => { w.value = round2(w.value); w.title = `${DAY_FULL[w.i]}: ${money(w.value)} over ${w.count} purchase${w.count === 1 ? "" : "s"}`; });
    if (spent > 0) C.columns($("fnWeekday"), wk, { yFormat: v => "₹" + v, aria: "Spending by weekday" });
    else C.empty($("fnWeekday"), "No spending in this period.");

    renderFrequency(cats, b, spent);
    renderInsights({ b, spend, cats, spent, perDay, wk });
  }

  function renderFrequency(cats, b, spent) {
    const box = $("fnFreq"); box.replaceChildren();
    if (!cats.length) { box.appendChild(h("p", "am-empty", "No spending in this period.")); return; }
    const table = h("table", "am-table"), head = h("tr");
    ["Category", "Purchases", "How often", "Avg per purchase", "Total", "Share"].forEach(t => head.appendChild(h("th", "", t)));
    table.appendChild(h("thead")).appendChild(head);
    const body = h("tbody");
    const often = count => { const gap = b.days / count; return gap <= 1.2 ? "about daily" : `every ${Math.round(gap * 10) / 10} days`; };
    cats.forEach(c => {
      const tr = h("tr");
      const name = h("td", "am-strong"), dot = h("i", "am-dot"); dot.style.background = colourFor(c.category);
      name.append(dot, document.createTextNode(" " + c.category));
      tr.append(name, h("td", "", String(c.count)), h("td", "", often(c.count)), h("td", "", money(round2(c.total / c.count))), h("td", "", money(c.total)), h("td", "", Math.round(c.total / spent * 100) + "%"));
      body.appendChild(tr);
    });
    const all = h("tr", "am-total");
    const n = cats.reduce((a, c) => a + c.count, 0);
    all.append(h("td", "am-strong", "Everything"), h("td", "", String(n)), h("td", "", often(n)), h("td", "", money(round2(spent / n))), h("td", "", money(spent)), h("td", "", "100%"));
    body.appendChild(all);
    table.appendChild(body); box.appendChild(table);
  }

  function renderInsights({ b, spend, cats, spent, perDay, wk }) {
    const box = $("fnInsights"); box.replaceChildren();
    if (!spend.length) { box.appendChild(h("p", "am-empty", "Log some spending and the patterns appear here.")); return; }
    const items = [];
    const top = cats[0];
    items.push({ tone: "info", title: "Biggest drain", text: `${top.category} takes ${Math.round(top.total / spent * 100)}% of your spending (${money(top.total)}).` });
    const freq = [...cats].sort((a, b2) => b2.count - a.count)[0];
    items.push({ tone: "info", title: "Most frequent", text: `${freq.category}: ${freq.count} purchase${freq.count === 1 ? "" : "s"}, ${money(round2(freq.total / freq.count))} each on average.` });
    const day = [...wk].sort((a, b2) => b2.value - a.value)[0];
    if (day.value > 0) items.push({ tone: "info", title: "Busiest day", text: `${DAY_FULL[day.i]} is when most of it goes: ${money(day.value)} in this period.` });
    const small = spend.filter(t => t.amount < SMALL_PURCHASE);
    if (small.length >= 3) items.push({ tone: "warn", title: "Small spends add up", text: `${small.length} purchases under ${money(SMALL_PURCHASE)} came to ${money(sum(small))}, which is ${Math.round(sum(small) / spent * 100)}% of everything you spent.` });
    const biggest = [...spend].sort((a, b2) => b2.amount - a.amount)[0];
    items.push({ tone: "info", title: "Biggest single spend", text: `${money(biggest.amount)} on ${biggest.category}, ${C.shortDate(biggest.date)}${biggest.note ? " (" + biggest.note + ")" : ""}.` });
    const bal = balance();
    if (bal <= 0) items.push({ tone: "bad", title: "Balance", text: bal === 0 ? "You are at zero." : `You are ${money(-bal)} below zero. Check your entries or set your balance again.` });
    else if (perDay > 0) items.push({ tone: bal / perDay < 7 ? "bad" : "good", title: "How long it lasts", text: `At ${money(round2(perDay))} a day, your ${money(bal)} lasts about ${Math.max(1, Math.floor(bal / perDay))} more day${Math.floor(bal / perDay) === 1 ? "" : "s"}.` });
    if (range === "month") {
      const now = C.parseKey(b.end), daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      items.push({ tone: "info", title: "Month pace", text: `At this rate you will spend about ${money(Math.round(perDay * daysInMonth))} this month.` });
    }
    const list = h("ul", "am-insights");
    items.forEach(i => { const li = h("li", "am-insight " + i.tone); li.append(h("strong", "", i.title), h("span", "", i.text)); list.appendChild(li); });
    box.appendChild(list);
  }

  function renderHistory() {
    const box = $("fnHistory"); box.replaceChildren();
    if (!tx.length) { box.appendChild(h("p", "am-empty", "Nothing logged yet. Set your balance, then add what you spend.")); return; }
    const list = [...tx].sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    list.slice(0, shown).forEach(t => {
      const row = h("div", "record-row"), details = h("div", "record-details");
      const amount = h("strong", t.kind === "in" ? "am-money-in" : "am-money-out", (t.kind === "in" ? "+" : "−") + money(t.amount).replace("−", ""));
      details.append(amount, h("p", "", `${t.date} · ${t.category}${t.note ? " · " + t.note : ""}`));
      const del = h("button", "record-delete", "Delete"); del.type = "button"; del.dataset.del = t.id;
      row.append(details, del); box.appendChild(row);
    });
    if (list.length > shown) { const more = h("button", "secondary am-more", `Show more (${list.length - shown} older)`); more.type = "button"; more.dataset.more = "1"; box.appendChild(more); }
  }

  function renderFinance() {
    if (!$("fnStats")) return;
    load();
    renderBalance(); renderAnalysis(); renderHistory();
  }

  function init() {
    const root = $("financeRoot");
    if (!root) return;
    buildShell(root);
    renderFinance();
    if (window.ApexDate && ApexDate.onDayChange)
      ApexDate.onDayChange(() => { const d = $("fnDate"); if (d) d.value = C.today(); renderFinance(); });
  }
  window.renderFinance = renderFinance;
  window.ApexFinance = { buildJsonExport, buildCsvExport, validateFinanceExport, exportJson: () => runExport("json"), exportCsv: () => runExport("csv") };
  if (window.ApexBoot) ApexBoot.step("finance-page", init); else init();
})();
