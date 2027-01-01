/* ==========================================
   APEX 5.8 — THE PYQ READER

   APEX's own PDF viewer for saved papers (pdf.js, bundled in
   vendor/pdfjs, so it works offline and inside the Windows app):
     * single-page and two-page (book) modes
     * zoom (fit page, fit width, 50–300 %), page number box, keyboard
     * full screen: the reader fills the window and the Windows app goes
       full screen too; F, the button or Escape leaves it
     * in two-page mode a page turns like a real book page: it curls up from
       its free edge, bends round, shows the next page on its back and lands
       on the other side, with shading that follows the curl.

   How the curl is drawn: the turning page is cut into narrow vertical
   strips, each joined to the one before it at an angle (CSS 3D). The angles
   change every frame so the strips form a bend that travels across the
   page, and each strip is shaded by how far it faces away from the light.
   Each strip holds a slice of the page already drawn on screen, so no
   page is drawn twice. It is a convincing physical curl in 3D, but the
   bend runs straight down the page: a corner-first diagonal curl (as when
   a page is lifted by one corner) is not drawn.

   While a page is turning, further page changes are ignored, so quick
   repeated presses can never leave a page half-turned. With "reduce
   motion" switched on in the system, pages change with a short fade.
   Single-page mode never animates.

   Not supported here: selecting or searching text inside the PDF, links,
   forms and printing. "Save a copy" opens the paper in another viewer.
   If this device cannot run the reader, the 5.7 viewer is used instead.
   ========================================== */
(() => {
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const b = (text, cls, fn, label) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); if (label) { n.setAttribute("aria-label", label); n.title = label; } return n; };
  const VENDOR = "vendor/pdfjs/";
  const MODE_KEY = "apexReaderMode";          // device only: "single" | "spread"
  const reduceMotion = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const ease = t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  let libPromise = null;
  function lib() {
    if (!libPromise) libPromise = import("./" + VENDOR + "pdf.min.mjs").then(m => {
      m.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.min.mjs";
      return m;
    }).catch(e => { libPromise = null; throw e; });
    return libPromise;
  }

  /* ------------------------------------------------------------------ */
  async function open(blob, opts = {}) {
    const title = opts.title || "Paper";
    let pdfjs;
    try { pdfjs = await lib(); }
    catch (e) { console.warn("APEX reader: pdf.js could not load; using the basic viewer", e); return fallback(blob, opts); }
    let doc;
    try {
      const data = new Uint8Array(await blob.arrayBuffer());
      doc = await pdfjs.getDocument({ data, isEvalSupported: false, standardFontDataUrl: VENDOR + "standard_fonts/", useSystemFonts: true }).promise;
    } catch (e) {
      console.warn("APEX reader: could not open the PDF", e);
      if (window.ApexDialog) ApexDialog.notify("This PDF could not be opened in APEX. Use “Save a copy” to open it elsewhere.", "bad");
      return fallback(blob, opts);
    }
    return new Reader(doc, blob, title, opts).show();
  }

  /* The 5.7 viewer: the browser's own PDF viewer in a frame. */
  function fallback(blob, opts) {
    const url = URL.createObjectURL(blob);
    const dlg = h("dialog", "pyq-viewer");
    const bar = h("div", "pyq-viewer-bar");
    const save = h("a", "secondary pyq-save", "Save a copy"); save.href = url; save.download = opts.saveName || "paper.pdf";
    bar.append(h("strong", "", opts.title || "Paper"), save, b("Close", "", () => dlg.close()));
    const frame = h("iframe"); frame.src = url; frame.title = opts.title || "Paper";
    dlg.append(bar, frame);
    dlg.addEventListener("close", () => { URL.revokeObjectURL(url); dlg.remove(); });
    document.body.appendChild(dlg); dlg.showModal();
    return { dialog: dlg, fallback: true };
  }

  /* ------------------------------------------------------------------ */
  class Reader {
    constructor(doc, blob, title, opts) {
      this.doc = doc; this.blob = blob; this.title = title; this.opts = opts;
      this.n = doc.numPages; this.page = 1;
      let m = "single"; try { m = localStorage.getItem(MODE_KEY) === "spread" ? "spread" : "single"; } catch (e) {}
      this.mode = this.n > 1 ? m : "single";
      this.zoom = "page";                     // "page" | "width" | number (1 = 100 %)
      this.sizes = new Map();                 // page → { w, h } at scale 1
      this.cache = new Map();                 // `${page}@${px}` → canvas
      this.turning = false; this.full = false; this.wasWindowFull = false; this.closed = false;
      this.url = URL.createObjectURL(blob);
    }
    /* ---------- building ---------- */
    show() {
      const dlg = this.dlg = h("dialog", "pyq-viewer apex-reader");
      dlg.setAttribute("aria-label", `Reading ${this.title}`);
      const bar = h("div", "pyq-viewer-bar rd-bar");
      bar.appendChild(h("strong", "rd-title", this.title));
      const nav = h("div", "rd-group"); nav.setAttribute("role", "group"); nav.setAttribute("aria-label", "Pages");
      this.prevBtn = b("‹", "secondary rd-btn", () => this.go(-1), "Previous page");
      this.nextBtn = b("›", "secondary rd-btn", () => this.go(1), "Next page");
      this.pageIn = h("input", "rd-page"); this.pageIn.type = "number"; this.pageIn.min = "1"; this.pageIn.max = String(this.n);
      this.pageIn.setAttribute("aria-label", "Page number"); this.pageIn.inputMode = "numeric";
      this.pageIn.addEventListener("change", () => this.goTo(Number(this.pageIn.value)));
      this.pageIn.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); this.goTo(Number(this.pageIn.value)); } e.stopPropagation(); });
      const of = h("span", "rd-of", `of ${this.n}`);
      nav.append(this.prevBtn, this.pageIn, of, this.nextBtn);
      const zoom = h("div", "rd-group"); zoom.setAttribute("role", "group"); zoom.setAttribute("aria-label", "Zoom");
      this.zoomLabel = h("span", "rd-zoom", "Fit");
      zoom.append(b("−", "secondary rd-btn", () => this.zoomBy(-1), "Zoom out"), this.zoomLabel, b("+", "secondary rd-btn", () => this.zoomBy(1), "Zoom in"),
                  b("Fit", "secondary rd-btn rd-fit", () => this.setZoom(this.zoom === "page" ? "width" : "page"), "Fit page or width"));
      const view = h("div", "rd-group"); view.setAttribute("role", "group"); view.setAttribute("aria-label", "View");
      this.modeBtn = b("", "secondary rd-btn rd-mode", () => this.setMode(this.mode === "spread" ? "single" : "spread"));
      this.modeBtn.disabled = this.n < 2;
      this.fullBtn = b("", "secondary rd-btn rd-full", () => this.setFull(!this.full));
      view.append(this.modeBtn, this.fullBtn);
      const save = h("a", "secondary pyq-save rd-save", "Save a copy"); save.href = this.url; save.download = this.opts.saveName || "paper.pdf";
      const close = b("Close", "rd-close", () => this.close());
      bar.append(nav, zoom, view, save, close);
      this.stage = h("div", "rd-stage"); this.stage.tabIndex = 0; this.stage.setAttribute("aria-label", "Paper pages");
      this.book = h("div", "rd-book"); this.stage.appendChild(this.book);
      this.live = h("p", "rd-live"); this.live.setAttribute("aria-live", "polite"); this.live.setAttribute("role", "status");
      this.exitFull = b("Exit full screen", "rd-exit-full", () => this.setFull(false), "Exit full screen (Esc)");
      dlg.append(bar, this.stage, this.live, this.exitFull);
      document.body.appendChild(dlg);
      dlg.showModal();
      this.wire();
      this.labels();
      this.layout();
      return this;
    }
    wire() {
      this.onKey = e => {
        if (e.target === this.pageIn) return;
        const k = e.key;
        if (["ArrowRight", "PageDown"].includes(k) || (k === " " && !e.shiftKey)) { e.preventDefault(); this.go(1); }
        else if (["ArrowLeft", "PageUp"].includes(k) || (k === " " && e.shiftKey)) { e.preventDefault(); this.go(-1); }
        else if (k === "Home") { e.preventDefault(); this.goTo(1); }
        else if (k === "End") { e.preventDefault(); this.goTo(this.n); }
        else if (k === "+" || k === "=") { e.preventDefault(); this.zoomBy(1); }
        else if (k === "-") { e.preventDefault(); this.zoomBy(-1); }
        else if ((k === "f" || k === "F") && !e.ctrlKey && !e.metaKey) { e.preventDefault(); this.setFull(!this.full); }
        else if (k === "F11") { e.preventDefault(); e.stopPropagation(); this.setFull(!this.full); }
      };
      this.dlg.addEventListener("keydown", this.onKey);
      /* Escape leaves full screen first; a second Escape closes the reader. */
      this.dlg.addEventListener("cancel", e => { if (this.full) { e.preventDefault(); this.setFull(false); } });
      this.dlg.addEventListener("close", () => this.cleanup());
      this.onResize = () => { clearTimeout(this.rt); this.rt = setTimeout(() => this.layout(), 120); };
      window.addEventListener("resize", this.onResize);
      this.onFsChange = () => { if (this.full && !document.fullscreenElement && this.usedDomFull) { this.usedDomFull = false; this.setFull(false); } };
      document.addEventListener("fullscreenchange", this.onFsChange);
      /* Swipe on touch screens. */
      let x0 = null;
      this.stage.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") x0 = e.clientX; });
      this.stage.addEventListener("pointerup", e => { if (x0 === null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 60 && this.stage.scrollWidth <= this.stage.clientWidth + 2) this.go(dx < 0 ? 1 : -1); });
    }
    labels() {
      this.modeBtn.textContent = this.mode === "spread" ? "Single page" : "Two pages";
      this.modeBtn.setAttribute("aria-label", this.mode === "spread" ? "Show one page at a time" : "Show two pages side by side, like a book");
      this.fullBtn.textContent = this.full ? "Exit full screen" : "Full screen";
      this.fullBtn.setAttribute("aria-pressed", String(this.full));
      this.zoomLabel.textContent = this.zoom === "page" ? "Fit page" : this.zoom === "width" ? "Fit width" : Math.round(this.zoom * 100) + "%";
      const [a, z] = this.visible();
      this.pageIn.value = String(a);
      this.prevBtn.disabled = a <= 1;
      this.nextBtn.disabled = (z || a) >= this.n;
      this.dlg.classList.toggle("is-full", this.full);
      this.dlg.dataset.mode = this.mode;
    }
    /* ---------- pages ---------- */
    /* Pages shown now: [n] in single mode, [left, right] in two-page mode
       (1–2, 3–4 …; the last spread may hold one page). */
    visible(p = this.page) {
      if (this.mode !== "spread") return [p];
      const left = p % 2 === 1 ? p : p - 1;
      return [left, left + 1 <= this.n ? left + 1 : null];
    }
    async size(p) {
      if (this.sizes.has(p)) return this.sizes.get(p);
      const pg = await this.doc.getPage(p); const vp = pg.getViewport({ scale: 1 });
      const s = { w: vp.width, h: vp.height }; this.sizes.set(p, s); return s;
    }
    /* The scale for this layout: how many CSS pixels per PDF point. */
    async scaleFor(pages) {
      const sz = await Promise.all(pages.filter(Boolean).map(p => this.size(p)));
      const w = sz.reduce((a, s) => a + s.w, 0) * (pages.length === 2 && !pages[1] ? 2 : 1), hgt = Math.max(...sz.map(s => s.h));
      const pad = 24, aw = Math.max(200, this.stage.clientWidth - pad * 2), ah = Math.max(200, this.stage.clientHeight - pad * 2);
      if (this.zoom === "width") return aw / w;
      const fit = Math.min(aw / w, ah / hgt);
      return this.zoom === "page" ? fit : fit * this.zoom;
    }
    async canvasFor(p, scale) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const s = await this.size(p);
      const cw = Math.round(s.w * scale), chh = Math.round(s.h * scale);
      const key = `${p}@${cw}x${chh}@${dpr}`;
      if (this.cache.has(key)) { const c = this.cache.get(key); this.cache.delete(key); this.cache.set(key, c); return c; }
      const pg = await this.doc.getPage(p);
      const c = document.createElement("canvas");
      c.width = Math.round(cw * dpr); c.height = Math.round(chh * dpr);
      c.style.width = cw + "px"; c.style.height = chh + "px";
      c.className = "rd-canvas"; c.dataset.page = String(p);
      await pg.render({ canvasContext: c.getContext("2d"), viewport: pg.getViewport({ scale: scale * dpr }) }).promise;
      this.cache.set(key, c);
      while (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value);   // keep memory small
      return c;
    }
    /* A page slot holding a fresh copy of a page's canvas (a canvas can only
       be in one place at a time, so the cached one is copied). */
    async slot(p, scale, side) {
      const box = h("div", "rd-page-slot " + side);
      if (!p) { box.classList.add("is-blank"); const s = await this.size(this.n); box.style.width = Math.round(s.w * scale) + "px"; box.style.height = Math.round(s.h * scale) + "px"; return box; }
      const src = await this.canvasFor(p, scale);
      box.appendChild(copyCanvas(src));
      box.dataset.page = String(p);
      return box;
    }
    async layout() {
      if (this.closed || this.turning) { this.pendingLayout = true; return; }
      const token = this.layoutToken = (this.layoutToken || 0) + 1;
      const pages = this.visible();
      try {
        const scale = this.scale = await this.scaleFor(pages);
        const slots = await Promise.all(pages.map((p, i) => this.slot(p, scale, pages.length === 1 ? "single" : i === 0 ? "left" : "right")));
        if (token !== this.layoutToken || this.closed) return;
        this.book.replaceChildren(...slots);
        this.book.dataset.mode = this.mode;
        this.labels();
        this.announce();
        this.prefetch();
      } catch (e) {
        console.warn("APEX reader: could not draw the page", e);
        this.book.replaceChildren(h("p", "rd-error", "This page could not be drawn. Try another page, or use “Save a copy”."));
      }
    }
    prefetch() {
      const [a, z] = this.visible();
      const step = this.mode === "spread" ? 2 : 1, next = (z || a) + 1, prev = a - step;
      const want = [];
      if (next <= this.n) want.push(next, next + 1);
      if (prev >= 1) want.push(prev, prev + 1);
      want.filter(p => p >= 1 && p <= this.n).forEach(p => { this.canvasFor(p, this.scale).catch(() => {}); });
    }
    announce() { const [a, z] = this.visible(); this.live.textContent = z ? `Pages ${a} and ${z} of ${this.n}` : `Page ${a} of ${this.n}`; }
    /* ---------- navigation ---------- */
    go(dir) {
      if (this.turning) return;                                    // one turn at a time
      const step = this.mode === "spread" ? 2 : 1;
      const [a] = this.visible();
      const target = a + dir * step;
      if (target < 1 || target > this.n) return;
      if (this.mode === "spread") this.turn(dir, target);
      else { this.page = target; this.layout(); this.stage.scrollTop = 0; }
    }
    goTo(p) {
      if (this.turning) return;
      p = Math.max(1, Math.min(this.n, Math.round(Number(p) || 1)));
      this.page = p; this.layout();
    }
    setMode(m) {
      if (this.turning) return;
      this.mode = m === "spread" && this.n > 1 ? "spread" : "single";
      try { localStorage.setItem(MODE_KEY, this.mode); } catch (e) {}
      this.labels(); this.layout();
    }
    setZoom(z) { if (this.turning) return; this.zoom = z; this.labels(); this.layout(); }
    zoomBy(dir) {
      const steps = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3];
      const cur = typeof this.zoom === "number" ? this.zoom : 1;
      let i = steps.findIndex(s => s >= cur - 1e-6); if (i < 0) i = steps.length - 1;
      if (typeof this.zoom !== "number") i = steps.indexOf(1) + (dir > 0 ? 1 : -1);
      else i += dir;
      this.setZoom(steps[Math.max(0, Math.min(steps.length - 1, i))]);
    }
    /* ---------- full screen ---------- */
    async setFull(on) {
      on = !!on;
      if (on === this.full) return;
      this.full = on; this.labels();
      const T = window.__TAURI__;
      const win = T && T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow() : null;
      try {
        if (win) {
          if (on) { try { this.wasWindowFull = await win.isFullscreen(); } catch (e) { this.wasWindowFull = false; } await win.setFullscreen(true); }
          else if (!this.wasWindowFull) await win.setFullscreen(false);
        } else if (on && document.fullscreenEnabled && this.dlg.requestFullscreen) {
          await this.dlg.requestFullscreen(); this.usedDomFull = true;
        } else if (!on && document.fullscreenElement) {
          this.usedDomFull = false; await document.exitFullscreen();
        }
      } catch (e) { console.warn("APEX reader: full screen is not available here; the reader fills the window instead", e); }
      /* The reader also fills the window by itself (class is-full), so full
         screen works even where the system refuses it. */
      setTimeout(() => this.layout(), 60);
      (on ? this.exitFull : this.fullBtn).focus();
    }
    /* ---------- the page turn ---------- */
    async turn(dir, target) {
      this.turning = true;
      this.dlg.classList.add("is-turning");
      try {
        const cur = this.visible(), next = this.visible(target);
        const scale = this.scale || await this.scaleFor(cur);
        /* Everything the turn needs is drawn before it starts. */
        const need = [cur[0], cur[1], next[0], next[1]].filter(Boolean);
        await Promise.all(need.map(p => this.canvasFor(p, scale)));
        if (this.closed) return;
        if (reduceMotion()) await this.fade(next, scale);
        else await this.curl(dir, cur, next, scale);
        this.page = target;
      } catch (e) {
        console.warn("APEX reader: page turn failed; showing the page directly", e);
        this.page = target;
      } finally {
        this.turning = false;
        this.dlg.classList.remove("is-turning");
        this.pendingLayout = false;
        await this.layout();
      }
    }
    async fade(next, scale) {
      const slots = await Promise.all(next.map((p, i) => this.slot(p, scale, i === 0 ? "left" : "right")));
      const layer = h("div", "rd-book rd-fade"); layer.dataset.mode = "spread"; layer.append(...slots);
      this.stage.appendChild(layer);
      await new Promise(res => requestAnimationFrame(() => { layer.classList.add("on"); setTimeout(res, 170); }));
      layer.remove();
    }
    async curl(dir, cur, next, scale) {
      /* Forward: the right page lifts and turns over the spine to the left;
         its back is the next spread's left page. Backward: the mirror image. */
      const fwd = dir > 0;
      const frontPage = fwd ? cur[1] : cur[0];
      const backPage = fwd ? next[0] : next[1];
      const under = await Promise.all([fwd ? cur[0] : next[0], fwd ? next[1] : cur[1]].map((p, i) => this.slot(p, scale, i === 0 ? "left" : "right")));
      this.book.replaceChildren(...under);
      const host = fwd ? under[1] : under[0];             // the half the leaf starts over
      const W = host.offsetWidth, H = host.offsetHeight;
      const frontCanvas = frontPage ? await this.canvasFor(frontPage, scale) : null;
      const backCanvas = backPage ? await this.canvasFor(backPage, scale) : null;
      const N = Math.max(12, Math.min(24, Math.round(W / 20)));
      const sw = W / N, OVER = 1.5;                       // strips overlap a little so no seam shows
      /* The leaf: strip 0 at the spine, each next strip hinged on the one before. */
      const leaf = h("div", "rd-leaf " + (fwd ? "fwd" : "back"));
      leaf.style.width = W + "px"; leaf.style.height = H + "px";
      leaf.style.left = (fwd ? host.offsetLeft : host.offsetLeft) + "px"; leaf.style.top = host.offsetTop + "px";
      const strips = [];
      let parent = leaf;
      for (let i = 0; i < N; i++) {
        const s = h("div", "rd-strip"); s.style.width = (sw + OVER) + "px"; s.style.height = H + "px";
        if (i === 0) { s.style[fwd ? "left" : "right"] = "0px"; }
        else { s.style[fwd ? "left" : "right"] = sw + "px"; }
        /* Columns of the page under this strip, counted from the spine. */
        const fx = fwd ? i * sw : W - (i + 1) * sw;         // front page column
        const bx = fwd ? W - (i + 1) * sw : i * sw;         // back page column (seen mirrored)
        const front = faceCanvas(frontCanvas, fwd ? fx : fx - OVER, sw + OVER, H, "front");
        const back = faceCanvas(backCanvas, fwd ? bx - OVER : bx, sw + OVER, H, "back");
        const fShade = h("i", "rd-shade"), bShade = h("i", "rd-shade");
        front.appendChild(fShade); back.appendChild(bShade);
        s.append(front, back); parent.appendChild(s); strips.push({ s, fShade, bShade });
        parent = s;
      }
      /* Soft shadows: on the page being uncovered, and on the page the leaf lands on. */
      const shadowUnder = h("i", "rd-cast " + (fwd ? "on-right" : "on-left"));
      const shadowLand = h("i", "rd-cast land " + (fwd ? "on-left" : "on-right"));
      under[fwd ? 1 : 0].appendChild(shadowUnder); under[fwd ? 0 : 1].appendChild(shadowLand);
      this.book.appendChild(leaf);
      const sign = fwd ? -1 : 1;
      const D = Number(window.__APEX_TURN_MS) > 0 ? Number(window.__APEX_TURN_MS) : 760;     // tests can slow it down
      await new Promise(resolve => {
        const t0 = performance.now();
        const frame = now => {
          if (this.closed) return resolve();
          const t = Math.min(1, (now - t0) / D), p = ease(t);
          const base = 180 * p;
          /* The free edge leads early in the turn and trails as it lands. */
          const lead = 140 * Math.sin(Math.PI * p) * (1 - 1.5 * p);
          const per = N > 1 ? 2 / (N * (N - 1)) : 0;
          let total = 0;
          strips.forEach(({ s, fShade, bShade }, i) => {
            const a = i === 0 ? base : lead * per * i;       // extra bend grows towards the edge
            total += a;
            s.style.transform = `rotateY(${(sign * a).toFixed(3)}deg)`;
            /* Light from the front: shade grows as a strip turns sideways. */
            const facing = Math.cos(total * Math.PI / 180);
            fShade.style.opacity = (Math.pow(Math.max(0, 1 - Math.max(0, facing)), 1.4) * 0.42).toFixed(3);
            bShade.style.opacity = (Math.pow(Math.max(0, 1 - Math.max(0, -facing)), 1.4) * 0.42).toFixed(3);
          });
          const lift = Math.sin(Math.PI * p);
          shadowUnder.style.opacity = (lift * 0.65 * (1 - p * 0.6)).toFixed(3);
          shadowUnder.style.setProperty("--reach", ((1 - p) * 100).toFixed(1) + "%");
          shadowLand.style.opacity = (Math.max(0, p - 0.45) / 0.55 * lift * 0.7).toFixed(3);
          if (t < 1) requestAnimationFrame(frame); else resolve();
        };
        requestAnimationFrame(frame);
      });
    }
    /* ---------- closing ---------- */
    close() { if (this.dlg.open) this.dlg.close(); else this.cleanup(); }
    async cleanup() {
      if (this.closed) return;
      this.closed = true;
      if (this.full) { try { await this.setFull(false); } catch (e) {} }
      window.removeEventListener("resize", this.onResize);
      document.removeEventListener("fullscreenchange", this.onFsChange);
      URL.revokeObjectURL(this.url);
      this.cache.clear();
      try { this.doc.destroy(); } catch (e) {}
      this.dlg.remove();
    }
  }
  function copyCanvas(src) {
    const c = document.createElement("canvas");
    c.width = src.width; c.height = src.height; c.style.width = src.style.width; c.style.height = src.style.height;
    c.className = "rd-canvas"; c.dataset.page = src.dataset.page;
    c.getContext("2d").drawImage(src, 0, 0);
    return c;
  }
  /* One strip's slice of a page. */
  function faceCanvas(src, x, w, H, side) {
    const box = h("div", "rd-face " + side);
    if (!src) { box.classList.add("is-blank"); return box; }
    const ratio = src.width / parseFloat(src.style.width);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w * ratio)); c.height = src.height;
    c.style.width = w + "px"; c.style.height = H + "px";
    const sx = Math.max(0, x * ratio), sw = Math.min(w * ratio, src.width - sx);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    if (sw > 0) ctx.drawImage(src, sx, 0, sw, src.height, Math.max(0, -x * ratio), 0, sw, c.height);
    box.appendChild(c);
    return box;
  }

  window.ApexPdfViewer = { open, _lib: lib, _Reader: Reader };
})();
