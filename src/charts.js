/* ==========================================
   APEX CHARTS — small shared drawing helpers for the Tests and Finance pages.
   Pure DOM and SVG. No libraries, no network, works offline.
   Exposed as window.ApexCharts. Loaded before tests.js and finance.js.
   ========================================== */
const ApexCharts = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const PALETTE = ["#3678ff", "#ef3340", "#35cf88", "#a78bfa", "#ffb547", "#43d9e8", "#f15bb5", "#a8dadc", "#8ab4ff", "#f4a261"];

  /* h() builds an HTML element, s() an SVG element. Text always goes in as
     textContent, never innerHTML, so nothing a user types can become markup. */
  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function s(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
  }
  function empty(box, message) { box.replaceChildren(h("p", "am-empty", message || "Nothing to show yet.")); }

  /* ---------- Money and dates ---------- */
  function money(value) {
    const n = Number(value) || 0, abs = Math.abs(n);
    const whole = Math.abs(abs - Math.round(abs)) < 0.005;
    const text = abs.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
    return (n < 0 ? "−" : "") + "₹" + text;
  }
  function parseKey(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0) : null;
  }
  function keyOf(date) {
    if (typeof localDateKey === "function") return localDateKey(date);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  function today() { return keyOf(new Date()); }
  function addDays(key, n) {
    const d = parseKey(key) || new Date();
    d.setDate(d.getDate() + n);
    return keyOf(d);
  }
  function dayDiff(a, b) {            /* whole days from a to b */
    const da = parseKey(a), db = parseKey(b);
    return da && db ? Math.round((db - da) / 86400000) : 0;
  }
  function shortDate(key) {
    const d = parseKey(key);
    return d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : String(key || "");
  }
  function weekday(key) {            /* 0 = Monday … 6 = Sunday */
    const d = parseKey(key);
    return d ? (d.getDay() + 6) % 7 : 0;
  }

  /* ---------- Horizontal bars ---------- */
  function bars(box, rows, emptyMessage) {
    box.replaceChildren();
    if (!rows.length) { empty(box, emptyMessage); return; }
    const max = Math.max(...rows.map(r => r.value), 0) || 1;
    rows.forEach(r => {
      const row = h("div", "am-row"), name = h("span", "am-row-name", r.label);
      const track = h("div", "am-track"), fill = h("div", "am-fill"), val = h("span", "am-row-value", r.display);
      fill.style.width = Math.max(2, r.value / max * 100) + "%";
      if (r.colour) fill.style.background = r.colour;
      if (r.title) row.title = r.title;
      track.appendChild(fill);
      row.append(name, track, val);
      box.appendChild(row);
    });
  }

  /* ---------- Donut (pie) ---------- */
  function donut(box, rows, centre, emptyMessage) {
    box.replaceChildren();
    const live = rows.filter(r => r.value > 0), total = live.reduce((a, r) => a + r.value, 0);
    if (!total) { empty(box, emptyMessage); return; }
    let angle = 0;
    const stops = live.map(r => {
      const start = angle; angle += r.value / total * 360;
      return `${r.colour} ${start}deg ${angle}deg`;
    });
    const wrap = h("div", "am-donut-wrap"), ring = h("div", "am-donut"), hole = h("div", "am-donut-hole");
    ring.style.background = `conic-gradient(${stops.join(",")})`;
    hole.append(h("strong", "", centre.big), h("small", "", centre.small || ""));
    ring.appendChild(hole);
    const legend = h("div", "am-legend");
    live.forEach(r => {
      const item = h("div", "am-legend-item"), dot = h("i", "am-dot");
      dot.style.background = r.colour;
      item.append(dot, h("span", "am-legend-name", r.label), h("span", "am-legend-value", r.display || Math.round(r.value / total * 100) + "%"));
      legend.appendChild(item);
    });
    wrap.append(ring, legend);
    box.appendChild(wrap);
  }

  /* ---------- Vertical columns ---------- */
  function columns(box, items, opt) {
    box.replaceChildren();
    opt = opt || {};
    if (!items.length) { empty(box, opt.emptyMessage); return; }
    const max = Math.max(...items.map(i => i.value), 1);
    const W = 520, H = 200, L = 46, R = 10, T = 14, B = 30, cw = W - L - R, ch = H - T - B;
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "am-svg", role: "img", "aria-label": opt.aria || "Chart" });
    const fmt = opt.yFormat || (v => String(v));
    for (let i = 0; i <= 4; i++) {
      const y = T + i / 4 * ch;
      svg.appendChild(s("line", { x1: L, x2: W - R, y1: y, y2: y, class: "am-grid-line" }));
      const label = s("text", { x: L - 6, y: y + 3, "text-anchor": "end", class: "am-axis" });
      label.textContent = fmt(Math.round(max * (1 - i / 4)));
      svg.appendChild(label);
    }
    const slot = cw / items.length, bw = Math.max(3, Math.min(30, slot * 0.62));
    items.forEach((item, i) => {
      const bh = item.value / max * ch, x = L + i * slot + (slot - bw) / 2, y = T + ch - bh;
      const rect = s("rect", { x, y, width: bw, height: item.value > 0 ? Math.max(1.5, bh) : 0, rx: 2, class: "am-bar" });
      if (item.colour) rect.setAttribute("style", "fill:" + item.colour);
      const tip = s("title"); tip.textContent = item.title || `${item.label}: ${item.value}`;
      rect.appendChild(tip); svg.appendChild(rect);
      if (!opt.labelEvery || i % opt.labelEvery === 0) {
        const label = s("text", { x: x + bw / 2, y: H - 10, "text-anchor": "middle", class: "am-axis" });
        label.textContent = item.label; svg.appendChild(label);
      }
    });
    box.appendChild(svg);
  }

  /* ---------- Line chart ---------- */
  function line(box, points, opt) {
    box.replaceChildren();
    opt = opt || {};
    if (!points.length) { empty(box, opt.emptyMessage); return; }
    const W = 520, H = 210, L = 40, R = 14, T = 14, B = 34, cw = W - L - R, ch = H - T - B;
    const lo = opt.yMin !== undefined ? opt.yMin : 0, hi = opt.yMax !== undefined ? opt.yMax : 100;
    const yOf = v => T + ch - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * ch;
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "am-svg", role: "img", "aria-label": opt.aria || "Trend chart" });
    for (let i = 0; i <= 4; i++) {
      const y = T + i / 4 * ch;
      svg.appendChild(s("line", { x1: L, x2: W - R, y1: y, y2: y, class: "am-grid-line" }));
      const label = s("text", { x: L - 6, y: y + 3, "text-anchor": "end", class: "am-axis" });
      label.textContent = (opt.yFormat || String)(Math.round(hi - (hi - lo) * i / 4));
      svg.appendChild(label);
    }
    (opt.refLines || []).forEach(ref => {
      const y = yOf(ref.value);
      svg.appendChild(s("line", { x1: L, x2: W - R, y1: y, y2: y, class: "am-ref-line" }));
    });
    const xs = points.map((p, i) => L + (points.length === 1 ? cw / 2 : i / (points.length - 1) * cw));
    const coords = points.map((p, i) => `${xs[i]},${yOf(p.value)}`);
    if (points.length > 1) {
      svg.appendChild(s("polygon", { points: `${xs[0]},${T + ch} ${coords.join(" ")} ${xs[xs.length - 1]},${T + ch}`, class: "am-area" }));
      svg.appendChild(s("polyline", { points: coords.join(" "), class: "am-line" }));
    }
    const step = Math.max(1, Math.ceil(points.length / 6));
    points.forEach((p, i) => {
      const dot = s("circle", { cx: xs[i], cy: yOf(p.value), r: 4, class: "am-point" });
      const tip = s("title"); tip.textContent = p.title || `${p.label}: ${p.value}`;
      dot.appendChild(tip); svg.appendChild(dot);
      if (i % step === 0) {
        const label = s("text", { x: xs[i], y: H - 10, "text-anchor": "middle", class: "am-axis" });
        label.textContent = p.label; svg.appendChild(label);
      }
    });
    box.appendChild(svg);
  }

  return { PALETTE, h, s, empty, money, parseKey, keyOf, today, addDays, dayDiff, shortDate, weekday, bars, donut, columns, line };
})();
window.ApexCharts = ApexCharts;
