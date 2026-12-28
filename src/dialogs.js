/* ==========================================
   APEX 5.7 — DIALOGS AND FEEDBACK

   One dialog system for the whole app, in APEX's own design, replacing the
   browser's confirm(), prompt() and alert() boxes, which looked nothing like
   APEX and could not say which record was about to change.

     ApexDialog.confirm({ title, message, record, details, confirmLabel,
                          cancelLabel, danger })            → Promise<boolean>
     ApexDialog.choose({ title, message, record, details, options: [{ value,
                         label, hint, primary, danger }], cancelLabel })
                                                            → Promise<value | null>
     ApexDialog.form({ title, message, record, fields: [{ name, label, type,
                       value, required, maxlength, options, placeholder,
                       min, max, step }], confirmLabel, validate })
                                                            → Promise<values | null>
     ApexDialog.notify(text, tone)   tone: "ok" | "bad" | ""   (a short toast)

   `record` names the thing being edited or deleted: { label, lines: [] }.
   Escape, the Cancel button and a click on the dimmed background all cancel.
   Destructive dialogs put the focus on Cancel, so Enter never deletes by
   accident. Only one dialog is open at a time; later ones wait their turn.

   Automated tests can answer dialogs through window.__APEX_TEST_DIALOG__
   (kind, options) → answer; returning undefined shows the dialog as normal.
   ========================================== */
(() => {
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  let chain = Promise.resolve();
  let seq = 0;

  function testAnswer(kind, opts) {
    try { if (typeof window.__APEX_TEST_DIALOG__ === "function") return window.__APEX_TEST_DIALOG__(kind, opts); } catch (e) {}
    return undefined;
  }

  function recordBlock(record) {
    if (!record) return null;
    const box = h("div", "apex-dlg-record");
    if (record.label) box.appendChild(h("strong", "", record.label));
    (record.lines || []).filter(Boolean).forEach(l => box.appendChild(h("span", "", l)));
    return box;
  }

  function fieldNode(f, idBase) {
    const wrap = h("label", "apex-dlg-field");
    const id = `${idBase}-${f.name}`;
    wrap.htmlFor = id;
    wrap.appendChild(h("span", "", f.label + (f.required ? "" : " (optional)")));
    let input;
    if (f.type === "textarea") { input = h("textarea"); input.rows = f.rows || 3; }
    else if (f.type === "select") {
      input = h("select");
      (f.options || []).forEach(o => { const opt = h("option", "", typeof o === "string" ? o : o.label); opt.value = typeof o === "string" ? o : o.value; input.appendChild(opt); });
    } else { input = h("input"); input.type = f.type || "text"; }
    input.id = id; input.name = f.name;
    ["maxlength", "min", "max", "step", "placeholder"].forEach(a => { if (f[a] !== undefined) input.setAttribute(a, f[a]); });
    if (f.required) input.required = true;
    if (f.value !== undefined && f.value !== null) input.value = String(f.value);
    wrap.appendChild(input);
    return { wrap, input };
  }

  /* Builds and shows one dialog. `kind` decides what it resolves with. */
  function show(kind, o) {
    return new Promise(resolve => {
      const answer = testAnswer(kind, o);
      if (answer !== undefined) { resolve(answer); return; }
      const dlg = h("dialog", "apex-dlg" + (o.danger ? " is-danger" : ""));
      const idBase = "apexDlg" + (++seq);
      dlg.setAttribute("aria-labelledby", idBase + "-title");
      const form = h("form", "apex-dlg-body"); form.method = "dialog"; form.noValidate = true;
      const title = h("h3", "apex-dlg-title", o.title || "Are you sure?"); title.id = idBase + "-title";
      form.appendChild(title);
      if (o.message) form.appendChild(h("p", "apex-dlg-message", o.message));
      const rec = recordBlock(o.record); if (rec) form.appendChild(rec);
      if (Array.isArray(o.details) && o.details.length) {
        const ul = h("ul", "apex-dlg-details");
        o.details.filter(Boolean).forEach(d => ul.appendChild(h("li", "", d)));
        form.appendChild(ul);
      }
      const inputs = {};
      if (kind === "form") (o.fields || []).forEach(f => { const n = fieldNode(f, idBase); inputs[f.name] = { f, input: n.input }; form.appendChild(n.wrap); });
      const err = h("p", "apex-dlg-error"); err.setAttribute("role", "alert"); form.appendChild(err);

      const acts = h("div", "apex-dlg-actions");
      let settled = false;
      const done = value => {
        if (settled) return; settled = true;
        try { dlg.close(); } catch (e) {}
        dlg.remove();
        if (prevFocus && typeof prevFocus.focus === "function" && document.contains(prevFocus)) { try { prevFocus.focus({ preventScroll: true }); } catch (e) {} }
        resolve(value);
      };
      const btn = (label, cls, fn) => { const b = h("button", cls, label); b.type = "button"; b.addEventListener("click", fn); return b; };
      const cancel = btn(o.cancelLabel || "Cancel", "secondary apex-dlg-cancel", () => done(kind === "confirm" ? false : null));
      acts.appendChild(cancel);
      let primaryBtn = null;
      if (kind === "choose") {
        (o.options || []).forEach(opt => {
          const b = btn(opt.label, (opt.danger ? "record-delete" : opt.primary ? "" : "secondary") + " apex-dlg-option", () => done(opt.value));
          if (opt.hint) b.title = opt.hint;
          if (opt.primary) primaryBtn = b;
          acts.appendChild(b);
        });
        const hints = (o.options || []).filter(x => x.hint);
        if (hints.length) {
          const ul = h("ul", "apex-dlg-hints");
          hints.forEach(x => { const li = h("li"); li.append(h("strong", "", x.label + ": "), x.hint); ul.appendChild(li); });
          form.insertBefore(ul, err);
        }
      } else {
        const submit = () => {
          if (kind === "confirm") return done(true);
          const values = {};
          for (const [name, { f, input }] of Object.entries(inputs)) {
            let v = input.value;
            if (f.type !== "textarea" && typeof v === "string") v = v.trim();
            if (f.required && (v === "" || v === null)) { err.textContent = `${f.label} is needed.`; input.focus(); return; }
            if (f.type === "number" && v !== "") { const n = Number(v); if (!Number.isFinite(n)) { err.textContent = `${f.label} must be a number.`; input.focus(); return; } v = n; }
            values[name] = v;
          }
          const problem = typeof o.validate === "function" ? o.validate(values) : null;
          if (problem) { err.textContent = problem; return; }
          done(values);
        };
        primaryBtn = btn(o.confirmLabel || (kind === "form" ? "Save changes" : "Confirm"), (o.danger ? "record-delete" : "") + " apex-dlg-confirm", submit);
        acts.appendChild(primaryBtn);
        form.addEventListener("submit", e => { e.preventDefault(); submit(); });
        form.addEventListener("keydown", e => {
          if (e.key === "Enter" && kind === "form" && e.target && e.target.tagName === "INPUT") { e.preventDefault(); submit(); }
        });
      }
      form.appendChild(acts);
      dlg.appendChild(form);
      dlg.addEventListener("cancel", e => { e.preventDefault(); done(kind === "confirm" ? false : null); });
      dlg.addEventListener("click", e => { if (e.target === dlg) done(kind === "confirm" ? false : null); });
      const prevFocus = document.activeElement;
      document.body.appendChild(dlg);
      try { dlg.showModal(); } catch (e) { dlg.setAttribute("open", ""); }
      /* Destructive dialogs start on Cancel; forms on their first field. */
      const firstField = kind === "form" ? Object.values(inputs)[0] : null;
      const target = firstField ? firstField.input : (o.danger ? cancel : (primaryBtn || cancel));
      setTimeout(() => { try { target.focus(); if (firstField && target.select && target.type !== "date") target.select(); } catch (e) {} }, 20);
    });
  }
  const queued = (kind, o) => { const p = chain.then(() => show(kind, o || {})); chain = p.catch(() => {}); return p; };

  /* ---------- toasts ---------- */
  function region() {
    let r = document.getElementById("apexFeedback");
    if (!r) { r = h("div", "apex-feedback"); r.id = "apexFeedback"; r.setAttribute("role", "status"); r.setAttribute("aria-live", "polite"); document.body.appendChild(r); }
    return r;
  }
  function notify(text, tone) {
    if (!text || !document.body) return;
    const t = h("div", "apex-feedback-item" + (tone ? " is-" + tone : ""), text);
    region().appendChild(t);
    setTimeout(() => t.classList.add("is-leaving"), 3200);
    setTimeout(() => t.remove(), 3600);
  }

  window.ApexDialog = {
    confirm: o => queued("confirm", o),
    choose: o => queued("choose", o),
    form: o => queued("form", o),
    notify
  };
})();
