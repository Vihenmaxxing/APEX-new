/* ==========================================
   APEX 5.6 — ALARM SETTINGS (Part 5)

   Settings → Alarm. On the Android app it manages alarms held by the native
   plugin (android-plugins/apex-alarm): they ring with APEX closed and the
   phone locked, survive restarts, and stop only after three maths questions
   are answered correctly. Alarms belong to the phone they were set on; they
   are not synced.

   On Windows, in a browser or on iPhone, this section explains where the
   alarm works and why it does not here.
   ========================================== */
(() => {
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const nat = () => window.ApexNative || {};
  const plugin = () => nat().alarm;
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DIFF = { easy: ["Easy", "like 47 + 28"], medium: ["Medium", "like 14 × 7 or 6 × 9 + 17"], hard: ["Hard", "like 23 × 17 or 19²"] };
  const SOUNDS = [["default", "Phone’s alarm sound"], ["raw:apex_pulse", "APEX Pulse"], ["raw:apex_rise", "APEX Rise"]];

  let alarms = [], status = null, editing = null, message = "", tone = "", loaded = false;

  function say(t, k) { message = t || ""; tone = k || ""; const m = $("alarmMsg"); if (m) { m.textContent = message; m.dataset.tone = tone; } }
  const pad = n => String(n).padStart(2, "0");
  function daysText(mask) {
    if (!mask) return "Once";
    if (mask === 127) return "Every day";
    if (mask === 31) return "Weekdays";
    if (mask === 96) return "Weekends";
    return DAYS.filter((_, i) => mask & (1 << i)).join(", ");
  }
  function untilText(at) {
    if (!at) return "";
    const mins = Math.max(0, Math.round((at - Date.now()) / 60000));
    if (mins < 60) return `rings in ${mins} min`;
    const hh = Math.floor(mins / 60), mm = mins % 60;
    if (hh < 24) return `rings in ${hh} h${mm ? " " + mm + " min" : ""}`;
    return "rings " + new Date(at).toLocaleString("en-IN", { weekday: "short", hour: "2-digit", minute: "2-digit" });
  }
  function blank() {
    return { id: 0, label: "", hour: 6, minute: 30, days: 31, enabled: true, sound: "default", soundName: "Phone’s alarm sound",
             difficulty: "medium", vibrate: true, gradual: true, snoozeMinutes: 0, maxSnoozes: 2 };
  }

  async function load() {
    if (!plugin()) return;
    try {
      const [l, s] = await Promise.all([plugin().list(), plugin().status()]);
      alarms = (l.alarms || []).slice().sort((a, z) => (a.hour * 60 + a.minute) - (z.hour * 60 + z.minute));
      status = s; loaded = true;
    } catch (e) { say("Could not read your alarms: " + (e.message || e), "bad"); }
    render();
  }

  /* ---------- pieces ---------- */
  function statusList() {
    const box = h("div", "alarm-status");
    if (!status) return box;
    const rows = [
      ["notifications", "Notifications", "Needed to show the alarm and its maths screen.", () => plugin().requestNotifications().then(s => { status = s; render(); if (!s.notifications) plugin().openSettings({ what: "notifications" }); })],
      ["exactAlarms", "Exact alarms (“Alarms & reminders”)", "Without it Android may ring a few minutes late.", () => plugin().openSettings({ what: "exact" })],
      ["fullScreen", "Full-screen alarm", "Lets the maths screen open over the lock screen.", () => plugin().openSettings({ what: "fullscreen" })],
      ["batteryUnrestricted", "Battery: unrestricted (recommended)", "Some phones stop apps in the background. Exact alarms usually work anyway.", () => plugin().openSettings({ what: "battery" })]
    ];
    rows.forEach(([key, title, why, fix]) => {
      const ok = !!status[key];
      const row = h("div", "alarm-check " + (ok ? "ok" : key === "batteryUnrestricted" ? "soft" : "bad"));
      const txt = h("div");
      txt.append(h("strong", "", (ok ? "✓ " : key === "batteryUnrestricted" ? "○ " : "! ") + title), h("small", "", ok ? "Ready." : why));
      row.appendChild(txt);
      if (!ok) row.appendChild(b(key === "notifications" ? "Allow" : "Open settings", "secondary", fix));
      box.appendChild(row);
    });
    return box;
  }
  function alarmRow(a) {
    const row = h("div", "alarm-row" + (a.enabled ? "" : " is-off"));
    const left = h("div", "alarm-row-copy");
    left.append(h("strong", "alarm-time", `${pad(a.hour)}:${pad(a.minute)}`));
    left.append(h("span", "", [a.label || "Alarm", daysText(a.days), DIFF[a.difficulty][0] + " maths"].join(" · ")));
    if (a.enabled && a.nextAt) left.append(h("small", "", untilText(a.nextAt)));
    const right = h("div", "alarm-row-actions");
    const sw = h("input"); sw.type = "checkbox"; sw.checked = !!a.enabled; sw.className = "alarm-switch";
    sw.setAttribute("aria-label", `${a.enabled ? "Turn off" : "Turn on"} the ${pad(a.hour)}:${pad(a.minute)} alarm`);
    sw.addEventListener("change", async () => {
      try { await plugin().setEnabled({ id: a.id, enabled: sw.checked }); say(sw.checked ? "Alarm on." : "Alarm off.", "ok"); }
      catch (e) { say("Could not change it: " + (e.message || e), "bad"); }
      load();
    });
    right.append(sw, b("Edit", "secondary", () => { editing = { ...a }; render(); }), b("Delete", "record-delete", async () => {
      if (!(await ApexDialog.confirm({ title: "Delete this alarm?", danger: true, confirmLabel: "Delete alarm",
        record: { label: `${pad(a.hour)}:${pad(a.minute)}${a.label ? " · " + a.label : ""}` } }))) return;
      try { await plugin().remove({ id: a.id }); say("Alarm deleted.", "ok"); } catch (e) { say("Could not delete it: " + (e.message || e), "bad"); }
      load();
    }));
    row.append(left, right);
    return row;
  }
  function field(label, node) { const w = h("label", "alarm-field"); w.append(h("span", "", label), node); return w; }

  function editor() {
    const a = editing, f = h("form", "alarm-editor"); f.noValidate = true;
    f.appendChild(h("h4", "", a.id ? "Edit alarm" : "New alarm"));
    const time = h("input"); time.type = "time"; time.required = true; time.value = `${pad(a.hour)}:${pad(a.minute)}`; time.id = "alarmTime";
    const label = h("input"); label.maxLength = 60; label.placeholder = "e.g. Study session, Morning run"; label.value = a.label; label.id = "alarmLabel";
    f.append(field("Time", time), field("Label (optional)", label));

    const days = h("div", "alarm-days"); days.setAttribute("role", "group"); days.setAttribute("aria-label", "Repeat on");
    const drawDays = () => {
      days.replaceChildren();
      DAYS.forEach((d, i) => {
        const on = !!(a.days & (1 << i));
        const c = b(d.slice(0, 1) + d.slice(1, 2).toLowerCase(), "alarm-day" + (on ? " on" : ""), () => { a.days ^= (1 << i); drawDays(); });
        c.setAttribute("aria-pressed", String(on)); c.setAttribute("aria-label", d); c.title = d; days.appendChild(c);
      });
      [["Weekdays", 31], ["Every day", 127], ["Once", 0]].forEach(([t, m]) => { const q = b(t, "secondary alarm-quick" + (a.days === m ? " on" : ""), () => { a.days = m; drawDays(); }); days.appendChild(q); });
      repeatNote.textContent = a.days ? `Repeats: ${daysText(a.days)}.` : "Rings once, then switches itself off.";
    };
    const repeatNote = h("small", "alarm-note");
    f.append(field("Repeat", days), repeatNote); drawDays();

    const sound = h("select"); sound.id = "alarmSound";
    SOUNDS.forEach(([v, t]) => sound.appendChild(new Option(t, v)));
    if (!SOUNDS.some(([v]) => v === a.sound)) sound.appendChild(new Option(a.soundName || "Chosen sound", a.sound));
    sound.appendChild(new Option("Choose a phone sound…", "__pick")); sound.appendChild(new Option("Use an audio file…", "__file"));
    sound.value = a.sound;
    sound.addEventListener("change", async () => {
      const v = sound.value;
      if (v === "__pick" || v === "__file") {
        try {
          const r = v === "__pick" ? await plugin().pickSystemSound() : await plugin().importSound();
          a.sound = r.sound; a.soundName = r.soundName;
        } catch (e) { if (!/cancel/i.test(e.message || e)) say(String(e.message || e), "bad"); }
        render(); return;
      }
      a.sound = v; a.soundName = sound.options[sound.selectedIndex].text;
    });
    const soundRow = h("div", "alarm-inline");
    soundRow.append(sound, b("Preview", "secondary", () => plugin().preview({ sound: a.sound }).catch(e => say(String(e.message || e), "bad"))));
    f.append(field("Sound", soundRow));

    const diff = h("div", "alarm-seg"); diff.setAttribute("role", "radiogroup"); diff.setAttribute("aria-label", "Maths difficulty");
    Object.entries(DIFF).forEach(([k, [t]]) => {
      const o = b(t, "secondary" + (a.difficulty === k ? " on" : ""), () => { a.difficulty = k; render(); });
      o.setAttribute("role", "radio"); o.setAttribute("aria-checked", String(a.difficulty === k)); diff.appendChild(o);
    });
    f.append(field("Maths to stop it", diff), h("small", "alarm-note", `Three questions ${DIFF[a.difficulty][1]}. All three must be right; a wrong answer shows the right one and gives a new question.`));

    const opts = h("div", "alarm-opts");
    const chk = (key, text) => { const l = h("label", "alarm-check-opt"), i = h("input"); i.type = "checkbox"; i.checked = !!a[key]; i.addEventListener("change", () => { a[key] = i.checked; }); l.append(i, " " + text); return l; };
    opts.append(chk("vibrate", "Vibrate"), chk("gradual", "Start quietly and get louder"));
    f.appendChild(opts);
    const snooze = h("select"); [[0, "Off — the maths is the only way out"], [5, "5 minutes"], [10, "10 minutes"]].forEach(([v, t]) => snooze.appendChild(new Option(t, v)));
    snooze.value = String(a.snoozeMinutes); snooze.addEventListener("change", () => { a.snoozeMinutes = Number(snooze.value); render(); });
    f.append(field("Snooze", snooze));
    if (a.snoozeMinutes) {
      const max = h("select"); [1, 2, 3].forEach(v => max.appendChild(new Option(`${v} time${v === 1 ? "" : "s"}`, v)));
      max.value = String(a.maxSnoozes || 2); max.addEventListener("change", () => { a.maxSnoozes = Number(max.value); });
      f.append(field("Snooze at most", max));
    }

    const acts = h("div", "alarm-actions");
    const save = h("button", "", a.id ? "Save alarm" : "Add alarm"); save.type = "submit";
    acts.append(save, b("Cancel", "secondary", () => { editing = null; render(); }),
                b("Test in 10 seconds", "secondary", async () => { read(); try { await plugin().testAlarm({ alarm: { ...a }, seconds: 10 }); say("Test alarm set for 10 seconds from now. Lock the phone to see the full experience.", "ok"); } catch (e) { say(String(e.message || e), "bad"); } }),
                b("Try the questions", "secondary", () => plugin().practice({ difficulty: a.difficulty })));
    f.appendChild(acts);
    function read() {
      const m = /^(\d{2}):(\d{2})$/.exec(time.value);
      if (m) { a.hour = Number(m[1]); a.minute = Number(m[2]); }
      a.label = label.value.trim().slice(0, 60);
      return !!m;
    }
    f.addEventListener("submit", async e => {
      e.preventDefault();
      if (!read()) { say("Choose a time for the alarm.", "bad"); time.focus(); return; }
      try {
        const r = await plugin().save({ alarm: { ...a } });
        editing = null;
        say(`Alarm set for ${pad(r.alarm.hour)}:${pad(r.alarm.minute)}, ${untilText(r.alarm.nextAt)}.` + (r.exact ? "" : " Allow exact alarms above so it rings on time."), r.exact ? "ok" : "bad");
        load();
      } catch (err) { say("Could not save the alarm: " + (err.message || err), "bad"); }
    });
    return f;
  }

  function unavailable() {
    const card = h("div");
    const where = window.APEX_PLATFORM && APEX_PLATFORM.isTauri ? "the Windows app" : /iPhone|iPad|iPod/.test(navigator.userAgent) ? "iPhone and iPad" : "a web browser";
    card.appendChild(h("p", "", `The APEX alarm runs on the APEX Android app. It is not available in ${where}.`));
    const why = h("ul", "alarm-why");
    [
      "On Android, APEX schedules the alarm with the system’s own alarm clock service, so it rings on time with APEX closed and the phone locked, and comes back after a restart.",
      "A web page or installed web app cannot ring reliably in the background: browsers pause or close pages that are not on screen. That is true on iPhone too, where web apps can only show notifications if you allow them, with no guaranteed timing and no way to require the maths before it stops.",
      "On Windows, a desktop app is not a practical alarm clock: the computer is usually asleep or shut down at alarm time."
    ].forEach(t => why.appendChild(h("li", "", t)));
    card.appendChild(why);
    return card;
  }

  function render() {
    const card = $("settingsAlarm"); if (!card) return;
    const body = card.querySelector(".alarm-body") || card.appendChild(h("div", "alarm-body"));
    body.replaceChildren();
    if (!plugin()) { body.appendChild(unavailable()); return; }
    if (!loaded) { body.appendChild(h("p", "muted-small", "Loading your alarms…")); return; }
    body.appendChild(statusList());
    if (editing) body.appendChild(editor());
    else {
      const list = h("div", "alarm-list");
      if (!alarms.length) list.appendChild(h("p", "empty-state", "No alarms yet."));
      alarms.forEach(a => list.appendChild(alarmRow(a)));
      body.appendChild(list);
      body.appendChild(b("Add an alarm", "", () => { editing = blank(); render(); }));
      body.appendChild(h("p", "muted-small", "Alarms belong to this phone and are not synced. Each one rings until three maths questions are answered correctly."));
    }
    const msg = h("p", "form-message alarm-msg", message); msg.id = "alarmMsg"; msg.dataset.tone = tone; msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
    body.appendChild(msg);
  }

  /* The card Settings shows; nav.js places it in the Alarm section. */
  function renderSettingsAlarm() {
    const c = $("settingsAlarm") || (() => { const x = h("div", "card"); x.id = "settingsAlarm"; x.appendChild(h("h3", "", "Alarm")); return x; })();
    if (!c.isConnected) { const root = $("settingsRoot"); if (root) root.appendChild(c); }
    render();
    if (plugin()) load();
    return c;
  }
  /* Coming back from Android's own settings screens: refresh the checklist. */
  document.addEventListener("visibilitychange", () => { if (!document.hidden && $("settingsAlarm") && plugin()) load(); });

  const rs = window.renderSettings;
  if (typeof rs === "function" && !rs.__alarm) {
    const wrapped = function () { const r = rs.apply(this, arguments); try { renderSettingsAlarm(); } catch (e) { console.error("Alarm settings:", e); } return r; };
    wrapped.__alarm = true; window.renderSettings = wrapped;
  }
  window.ApexAlarmUI = { render: renderSettingsAlarm, load, daysText, untilText };
})();
