/* ==========================================
   APEX 5.6 / 5.7 / 5.8 — APEX REWARDS: credits, challenges, the Apex Store

   5.8: challenges have a duration (short-term today, medium-term this week,
   long-term this month and lifetime milestones) and five tiers, with
   filters. The Store has more kinds of cosmetics (accent colours, clock
   faces, heading fonts, badges, frames); cosmetics58.js equips them, and
   your choices now sync. Amounts show the Apex Credits token.

   The server owns every number here (supabase/apex-progression.sql). This
   file only displays what the server sends, asks it to claim a challenge or
   buy an item, and applies cosmetics the player owns.

   Device-only storage (never synced, never in backups):
     apexProgressionCache  the last answer from the server, for offline display
   (5.8: the UI style and app icon in use moved to apexCosmetics, see
   cosmetics58.js.)
   Editing the cache changes nothing on the server; at most it changes what
   this one device shows until the next refresh replaces it.

   5.7 — WHY REWARDS DID NOT LOAD, AND WHAT CHANGED
     * The cached answer was tied to the Player ID from the profile. Until the
       profile had loaded (or whenever loading it failed) the Rewards page
       treated the cache as another player's and showed nothing. It is now
       tied to the signed-in account's id, which the session always has.
     * Rewards were only fetched when the page was opened or when another
       device's records arrived. They now load when you sign in, when the
       device is linked, at start-up, after every completed sync, and when
       APEX comes back online or to the foreground.
     * A refresh requested while one was running was dropped; it now runs
       straight afterwards.
     * Anonymous requests (the Store catalogue) sent the key as a bearer
       token, which newer Supabase keys (sb_publishable_…) are not; see
       cloud.js.
     * Claiming pushed nothing first, so a challenge finished a moment ago
       showed "Not finished yet". Claiming now syncs first, and a button
       cannot be pressed twice.
     * The page shows real loading, empty and error states, with the server's
       message and a Retry button, instead of an empty screen.
   ========================================== */
(() => {
  const CACHE = "apexProgressionCache";
  const $ = id => document.getElementById(id);
  const h = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const b = (text, cls, fn) => { const n = h("button", cls || "", text); n.type = "button"; n.addEventListener("click", fn); return n; };
  const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) { return "UTC"; } };
  const cloud = () => window.ApexCloud;
  const ready = () => !!(cloud() && cloud().enabled && cloud().status().signedIn && cloud().linkState() === "linked");
  const signedInId = () => { try { return (cloud() && cloud().userId && cloud().userId()) || null; } catch (e) { return null; } };
  const online = () => navigator.onLine !== false;

  /* ---------- cache ---------- */
  function readCache() { try { const c = JSON.parse(localStorage.getItem(CACHE) || "null"); return c && typeof c === "object" ? c : {}; } catch (e) { return {}; } }
  function writeCache(c) { try { localStorage.setItem(CACHE, JSON.stringify(c)); } catch (e) {} }
  /* The cache belongs to one account: the signed-in user's id, which the
     session carries from the moment of sign-in (the profile may not have
     loaded yet). Never show another player's credits. */
  function data() {
    const c = readCache(), me = signedInId();
    if (!c.data || !c.user || !me || c.user !== me || !ready()) return null;
    return c.data;
  }
  /* The server's answer, checked before it is cached or drawn, so a partial
     answer can never break the page. */
  function clean(d) {
    if (!d || typeof d !== "object") throw new Error("The server sent an empty answer.");
    const list = x => (Array.isArray(x) ? x.filter(c => c && typeof c === "object" && c.id) : []);
    return { ...d, balance: Math.max(0, Number(d.balance) || 0), level: Math.max(1, Number(d.level) || 1),
             daily: list(d.daily), weekly: list(d.weekly), monthly: list(d.monthly), milestones: list(d.milestones),
             owned: Array.isArray(d.owned) ? d.owned : [], ledger: Array.isArray(d.ledger) ? d.ledger : [] };
  }
  const owns = id => { const d = data(); return !!(d && (d.owned || []).some(o => o.id === id)); };

  /* ---------- applying cosmetics (5.8: cosmetics58.js does the work) ---------- */
  const C = () => window.ApexCosmetics;
  function applySaved() { if (C() && !C().previewing()) C().apply(); }
  const slotOf = item => (C() ? C().slotOfItem(item.id) : null);
  const COSMETIC_KINDS = new Set(["theme", "style", "icon", "accent", "clock", "font", "badge", "frame"]);

  /* ---------- previews: temporary, never saved ---------- */
  let preview = null;
  function startPreview(item) {
    endPreview();
    const so = slotOf(item); if (!so) return;
    preview = { item };
    C().startPreview(so.slot, so.id);
    const bar = h("div", "rw-preview"); bar.id = "rwPreview"; bar.setAttribute("role", "status");
    bar.appendChild(h("span", "", `Previewing ${item.name}. Nothing is saved.`));
    /* Things that only show in one place are shown in the bar itself. */
    if (item.kind === "badge" || item.kind === "frame") bar.appendChild(C().playerMark(playerName()));
    if (item.kind === "clock" && window.ApexHome && ApexHome.clockSample) bar.appendChild(ApexHome.clockSample(so.slot === "clockAnalogue" ? "analogue" : "digital", so.id, true));
    if (item.purchasable && !owns(item.id)) { const bb = b("", "", () => buy(item)); ApexToken.label(bb, "Buy · ", item.price); bar.appendChild(bb); }
    bar.appendChild(b("End preview", "secondary", endPreview));
    document.body.appendChild(bar);
    preview.timer = setTimeout(endPreview, 90 * 1000);
  }
  function endPreview() {
    if (!preview) return;
    clearTimeout(preview.timer); preview = null;
    const bar = $("rwPreview"); if (bar) bar.remove();
    if (C()) C().endPreview();
    applySaved();
  }
  const playerName = () => { try { const p = cloud() && cloud().profile && cloud().profile(); return (p && (p.username || p.display_name)) || "APEX"; } catch (e) { return "APEX"; } };

  /* ---------- talking to the server ---------- */
  const rpc = (name, args) => cloud()._internal.rpc(name, args || {});
  let catalogue = readCache().catalogue || [];
  let message = "", tone = "", busy = false, pending = false;
  /* Loading state, shown on the page: idle | loading | ready | error. */
  const load = { state: "idle", error: "", catalogueError: "", at: 0 };
  function say(text, t) { message = text || ""; tone = t || ""; const m = $("rwMsg"); if (m) { m.textContent = message; m.dataset.tone = tone; } }

  let catalogueLoading = null;
  function loadCatalogue() {
    if (!cloud() || !cloud().enabled || !online()) return Promise.resolve();
    if (catalogueLoading) return catalogueLoading;
    catalogueLoading = (async () => {
      try {
        /* The catalogue is public. Signed in, the player's own token is used. */
        const list = await cloud()._internal.http("GET", "/rest/v1/store_items?select=*&order=sort.asc", undefined, { auth: !!cloud().status().signedIn });
        if (!Array.isArray(list)) throw new Error("The Store answered in an unexpected format.");
        catalogue = list; load.catalogueError = "";
        const c = readCache(); c.catalogue = list; writeCache(c);
      } catch (e) { load.catalogueError = (e && e.message) || String(e); /* the cached catalogue is still used */ }
      finally { catalogueLoading = null; }
    })();
    return catalogueLoading;
  }
  const grantTried = new Set();     // one starting-grant attempt per account per session
  async function refresh(opts = {}) {
    if (!cloud() || !cloud().enabled) { render(); renderHeader(); return; }
    if (!ready()) { load.state = "idle"; render(); renderHeader(); if (online()) loadCatalogue().then(() => render()); return; }
    if (!online()) { render(); renderHeader(); return; }
    if (busy) { pending = true; return; }               // run again as soon as this one ends
    busy = true; pending = false;
    const me = signedInId();
    if (!data()) load.state = "loading";
    render();
    try {
      await loadCatalogue();
      let d = clean(await rpc("my_progression", { p_tz: tz() }));
      const synced = cloud().status().lastSync;
      if (!d.grant_claimed && synced && !grantTried.has(me)) {
        grantTried.add(me);
        try {
          const g = await rpc("claim_starting_grant", { p_tz: tz() });
          if (g && g.ok && g.amount > 0) say(`Welcome to Apex Credits: ${ApexToken.text(g.amount)} for your history (${g.from.study_hours} study hours, ${g.from.workouts} workouts, level ${g.from.level}).`, "ok");
          d = clean(await rpc("my_progression", { p_tz: tz() }));
        } catch (e) { grantTried.delete(me); console.warn("APEX rewards: starting grant", e); }
      }
      if (signedInId() !== me) return;                    // signed out or switched while loading
      const c = readCache(); delete c.player; c.user = me; c.data = d; c.at = new Date().toISOString(); writeCache(c);
      load.state = "ready"; load.error = ""; load.at = Date.now();
      applySaved();
    } catch (e) {
      load.state = "error"; load.error = (e && e.message) || String(e);
      console.warn("APEX rewards: could not load", e);
    }
    finally {
      busy = false; render(); renderHeader();
      if (pending) { pending = false; setTimeout(() => refresh(), 50); }
      /* Unlocks may have changed: redraw the analytics that depend on them. */
      try { if (typeof window.renderStudyInsights === "function") window.renderStudyInsights(); } catch (e) {}
      try { if (typeof fitTab !== "undefined" && fitTab === "advanced") renderFitness(); } catch (e) {}
    }
  }

  const claiming = new Set();
  async function claim(ch, button) {
    if (claiming.has(ch.id)) return;                     // a second press does nothing
    claiming.add(ch.id);
    if (button) { button.disabled = true; button.setAttribute("aria-busy", "true"); button.textContent = "Claiming…"; }
    try {
      /* The server counts synced records, so anything logged a moment ago is
         sent first. */
      try { await cloud().syncNow("claim"); } catch (e) {}
      const r = await rpc("claim_challenge", { p_id: ch.id, p_tz: tz() });
      if (r.ok) say(`+${ApexToken.text(r.reward)} for “${ch.title}”.` + (r.unlocked ? ` Unlocked: ${nameOf(r.unlocked)}.` : ""), "ok");
      else say({ not_done: "Not finished yet. Sync your latest records and try again.", already_claimed: "Already claimed.", not_active: "That challenge has rotated out." }[r.reason] || "Could not claim.", "bad");
    } catch (e) { say("Could not claim: " + (e.message || e) + " Nothing was changed; try again.", "bad"); }
    finally { claiming.delete(ch.id); }
    await refresh({ force: true });
  }
  let buying = false;
  async function buy(item) {
    const d = data(); if (!d) return;
    if (owns(item.id)) { say("You already own this.", "bad"); return; }
    if (d.balance < item.price) { say(`You need ${ApexToken.text(item.price - d.balance)} more for ${item.name}.`, "bad"); return; }
    const ok = await ApexDialog.confirm({ title: `Buy ${item.name}?`, record: { label: item.name, lines: [item.description, `Price: ${ApexToken.text(item.price)} · you will have ${ApexToken.text(d.balance - item.price)} left`] },
                                          confirmLabel: `Buy for ${ApexToken.text(item.price)}` });
    if (!ok) return;
    if (buying) return;
    buying = true;
    try {
      const r = await rpc("purchase_item", { p_item: item.id });
      if (r.ok) say(`${item.name} is yours.` + (item.kind === "analytics" ? " Find it under Fitness → Advanced." : item.kind === "badge" || item.kind === "frame" ? " Press “Equip” to show it." : " Press “Use” to switch to it."), "ok");
      else say({ insufficient: "Not enough credits.", owned: "You already own this.", not_for_sale: "This one can’t be bought; see how to unlock it." }[r.reason] || "Could not buy.", "bad");
    } catch (e) { say("Could not buy: " + (e.message || e) + " Your credits were not touched.", "bad"); }
    finally { buying = false; }
    endPreview();
    await refresh({ force: true });
  }
  function use(item) {
    const so = slotOf(item); if (!so) return;
    endPreview();
    if (!C().equip(so.slot, so.id)) { say(`${item.name} is not owned on this account yet.`, "bad"); return; }
    say(`Now using ${item.name}.`, "ok"); render();
  }
  function stopUsing(item) {
    const so = slotOf(item); if (!so) return;
    endPreview();
    if (so.slot === "theme") C().equip("theme", "default"); else C().unequip(so.slot);
    say(`Stopped using ${item.name}.`, "ok"); render();
  }
  const inUse = item => {
    const so = slotOf(item); if (!so || !C()) return false;
    const e = C().get();
    if (so.slot === "theme") return typeof apexGetTheme === "function" && apexGetTheme() === so.id;
    return e[so.slot] === so.id;
  };
  const nameOf = id => (catalogue.find(i => i.id === id) || {}).name || id;

  /* ---------- formatting ---------- */
  function fmt(metric, v) {
    v = Number(v) || 0;
    if (metric === "study_minutes" || metric === "subject_best_minutes") { const hh = Math.floor(v / 60), mm = Math.round(v % 60); return hh ? `${hh}h${mm ? " " + mm + "m" : ""}` : `${mm}m`; }
    if (metric === "run_km") return `${Math.round(v * 10) / 10} km`;
    if (metric === "football_minutes") return `${Math.round(v)} min`;
    if (/_days$/.test(metric) || /_streak$/.test(metric)) return `${v} day${v === 1 ? "" : "s"}`;
    if (metric === "study_subjects" || metric === "test_subjects") return `${v} subject${v === 1 ? "" : "s"}`;
    if (metric === "player_level") return `level ${v}`;
    return String(Math.round(v));
  }
  const TIERS = [["easy", "Easy"], ["moderate", "Moderate"], ["hard", "Hard"], ["extreme", "Extreme"], ["legendary", "Legendary"]];
  const TIER_NAME = Object.fromEntries(TIERS);
  const tierOf = ch => ({ medium: "moderate", elite: "extreme" }[ch.tier || ch.difficulty] || ch.tier || ch.difficulty || "easy");
  const DURATIONS = [["short", "Short-term"], ["medium", "Medium-term"], ["long", "Long-term"]];
  const durationOf = ch => ch.duration || (ch.cadence === "daily" ? "short" : ch.cadence === "weekly" ? "medium" : "long");
  const AREAS = { study: "Study", tests: "Tests", fitness: "Fitness", habits: "Habits", planning: "Planning", progress: "Level", tasks: "Tasks" };

  /* ---------- page ---------- */
  let tab = "challenges";
  const filters = { duration: "", tier: "", area: "", status: "" };
  const storeFilter = { kind: "", owned: false };
  function challengeCard(ch) {
    const done = ch.claimed, ready_ = ch.claimable, tier = tierOf(ch);
    const card = h("div", "rw-card tier-" + tier + (done ? " is-done" : ready_ ? " is-ready" : ""));
    const top = h("div", "rw-card-top");
    top.append(h("h4", "", ch.title), h("span", "rw-pill tier " + tier, TIER_NAME[tier] || tier));
    const sub = h("span", "rw-domain", `${AREAS[ch.domain] || ch.domain || ""} · ${{ daily: "today", weekly: "this week", monthly: "this month", milestone: "lifetime" }[ch.cadence] || ""}`);
    card.append(top, sub, h("p", "", ch.description));
    const bar = h("div", "rw-progress"), fill = h("i");
    fill.style.width = Math.max(0, Math.min(100, (Number(ch.value) / (Number(ch.target) || 1)) * 100)) + "%";
    bar.appendChild(fill); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", ch.title);
    bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", String(ch.target)); bar.setAttribute("aria-valuenow", String(Math.min(ch.value, ch.target)));
    card.appendChild(bar);
    const row = h("div", "rw-row");
    row.append(h("span", "", `${fmt(ch.metric, Math.min(ch.value, ch.target))} / ${fmt(ch.metric, ch.target)}`), ApexToken.amount(ch.reward, { sign: true, cls: "rw-reward" }));
    card.appendChild(row);
    if (ch.unlocks) card.appendChild(h("p", "rw-unlock", `Also unlocks ${nameOf(ch.unlocks)}.`));
    if (ch.unmeasured) card.appendChild(h("p", "rw-unlock", "This one could not be measured just now; it can be claimed once it is."));
    const acts = h("div", "rw-actions");
    if (done) acts.appendChild(h("span", "rw-status owned", "Claimed ✓"));
    else if (ready_) { const c = b(claiming.has(ch.id) ? "Claiming…" : "Claim reward", "", () => claim(ch, c)); c.disabled = !online() || claiming.has(ch.id); acts.appendChild(c); }
    card.appendChild(acts);
    return card;
  }
  function section(title, list, note, empty) {
    const s = h("section", "rw-section");
    s.appendChild(h("h3", "", title));
    if (note) s.appendChild(h("p", "muted-small", note));
    if (!list.length) { s.appendChild(h("p", "empty-state rw-empty", empty || "Nothing here matches the filters.")); return s; }
    const g = h("div", "rw-grid"); list.forEach(x => g.appendChild(x)); s.appendChild(g);
    return s;
  }
  /* A small picture of what an item does. */
  function itemVisual(item) {
    const so = slotOf(item), id = so ? so.id : "";
    if (item.kind === "theme") {
      const themes = typeof APEX_THEMES !== "undefined" ? APEX_THEMES : [];      // a top-level const, not on window
      const t = themes.find(x => x.item === item.id);
      if (t) { const sw = h("div", "rw-swatch"); t.dots.forEach(c => { const i = h("i"); i.style.background = c; sw.appendChild(i); }); return sw; }
    }
    if (item.kind === "accent" && C()) { const sw = h("div", "rw-swatch"); const i = h("i"); i.style.background = C().SWATCH[id] || "#888"; sw.appendChild(i); return sw; }
    if (item.kind === "icon" && C()) { const img = h("img", "rw-icon"); img.src = C().iconUrl(id, 64); img.alt = ""; return img; }
    if (item.kind === "badge" && C()) { const w = h("span", "rw-badge-sample"); w.appendChild(C().badgeSvg(id)); return w; }
    if (item.kind === "frame" && C()) { const w = h("span", "apex-mark-ring rw-frame-sample frame-" + id); w.appendChild(h("span", "apex-mark-face", "A")); return w; }
    if (item.kind === "font") { const w = h("span", "rw-font-sample font-" + id, "Aa"); return w; }
    if (item.kind === "clock" && window.ApexHome && ApexHome.clockSample) return ApexHome.clockSample(so && so.slot === "clockAnalogue" ? "analogue" : "digital", id, false);
    return null;
  }
  function itemCard(item) {
    const d = data(), owned = owns(item.id);
    const card = h("div", "rw-card rw-item kind-" + item.kind + (owned ? " is-done" : ""));
    const top = h("div", "rw-card-top");
    top.appendChild(h("h4", "", item.name));
    const vis = itemVisual(item); if (vis) top.appendChild(vis);
    card.append(top, h("p", "", item.description));
    const status = h("p", "rw-status");
    if (owned) { status.textContent = inUse(item) ? "Owned · in use" : "Owned"; status.classList.add("owned"); }
    else if (item.purchasable) { status.appendChild(ApexToken.amount(item.price)); if (d && d.balance < item.price) status.appendChild(document.createTextNode(` · ${ApexToken.fmt(item.price - d.balance)} more needed`)); }
    else if (item.unlock_level) status.textContent = `Unlocks at level ${item.unlock_level}` + (d ? ` · you are level ${d.level}` : "");
    else if (item.unlock_milestone) status.textContent = `Earned with the “${(d && (d.milestones || []).find(m => m.id === item.unlock_milestone) || {}).title || "milestone"}” milestone`;
    card.appendChild(status);
    if (item.purchasable && item.unlock_milestone && !owned) card.appendChild(h("p", "", "Or earn it free with a milestone — see Challenges."));
    const acts = h("div", "rw-actions");
    if (COSMETIC_KINDS.has(item.kind)) {
      if (owned) {
        if (inUse(item)) acts.appendChild(b(item.kind === "theme" ? "Use default theme" : "Unequip", "secondary", () => stopUsing(item)));
        else acts.appendChild(b(item.kind === "badge" || item.kind === "frame" ? "Equip" : "Use", "", () => use(item)));
      } else acts.appendChild(b("Preview", "secondary", () => startPreview(item)));
    } else acts.appendChild(b(owned ? "Open" : "See what’s inside", owned ? "" : "secondary", () => {
      if (item.id === "analytics-study") { apexOpenPage("study"); setTimeout(() => { const x = $("studyInsights"); if (x) x.scrollIntoView({ behavior: "smooth", block: "start" }); }, 80); }
      else { apexOpenPage("fitness"); try { fitTab = "advanced"; renderFitness(); } catch (e) {} }
    }));
    if (!owned && item.purchasable) {
      const buyBtn = b("", "", () => buy(item)); ApexToken.label(buyBtn, "Buy · ", item.price);
      buyBtn.disabled = !ready() || !online() || !d || d.balance < item.price || buying;
      acts.appendChild(buyBtn);
    }
    card.appendChild(acts);
    return card;
  }
  function stateBox(kind, title, text, detail) {
    const box = h("div", "rw-state" + (kind === "error" ? " is-error" : ""));
    box.setAttribute("role", kind === "error" ? "alert" : "status");
    box.append(h("h4", "", title), h("p", "", text));
    if (detail) box.appendChild(h("code", "", detail));
    if (kind !== "loading") box.appendChild(b("Retry", "secondary", () => { load.catalogueError = ""; refresh({ force: true }); }));
    return box;
  }
  function skeleton() {
    const g = h("div", "rw-skeleton"); g.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 3; i++) g.appendChild(h("i"));
    return g;
  }
  function select(label, value, options, onChange) {
    const w = h("label", "rw-filter"); w.appendChild(h("span", "", label));
    const s = h("select"); s.setAttribute("aria-label", label);
    options.forEach(([v, l]) => { const o = h("option", "", l); o.value = v; s.appendChild(o); });
    s.value = value; s.addEventListener("change", () => onChange(s.value));
    w.appendChild(s); return w;
  }
  function earnCard() {
    const box = h("details", "card rw-earn");
    box.appendChild(h("summary", "", "How Apex Credits are earned"));
    const ul = h("ul");
    [
      "Challenges: short-term ones change every day, medium-term ones every week (Monday), monthly ones on the 1st, and milestones are for life.",
      "Each challenge pays once per day, week, month or lifetime. Easy ones pay a few credits; legendary ones pay up to 500.",
      "Progress is measured by the server from your synced records, so log your study, tests, workouts and habits as usual and press Claim reward.",
      "Completing a monthly target or a long-term goal counts for planning challenges when it was set on an earlier day.",
      "Some milestones also unlock Store items for free, and new players get a one-time starting grant based on their history.",
      "Credits are spent only when you buy something, and never go below zero. Every change is listed under History."
    ].forEach(t => ul.appendChild(h("li", "", t)));
    box.appendChild(ul);
    return box;
  }
  /* The page is never left blank: if drawing fails, it says so. */
  function render() {
    try { renderPage(); }
    catch (e) {
      console.error("APEX rewards: could not draw the page", e);
      const root = $("rewardsRoot"); if (!root) return;
      root.replaceChildren(stateBox("error", "The Rewards page could not be drawn", "Nothing was changed on your account. Press Retry; if it keeps happening, please report this message:", (e && e.message) || String(e)));
    }
  }
  function renderPage() {
    const root = $("rewardsRoot"); if (!root) return;
    const d = data();
    root.replaceChildren();
    const bar = h("div", "rw-bar");
    const bal = h("div", "rw-balance");
    if (C()) bal.appendChild(C().playerMark(playerName()));
    const big = h("strong", "rw-balance-num"); big.appendChild(ApexToken.svg("tk-big")); big.appendChild(document.createTextNode(d ? ApexToken.fmt(d.balance) : "—"));
    bal.append(big, h("span", "", "Apex Credits"));
    if (d) bal.appendChild(h("span", "rw-level", `Level ${d.level}`));
    const tabs = h("div", "rw-tabs"); tabs.setAttribute("role", "tablist");
    [["challenges", "Challenges"], ["store", "Apex Store"], ["history", "History"]].forEach(([v, l]) => {
      const t = b(l, "secondary" + (tab === v ? " on" : ""), () => { tab = v; render(); });
      t.setAttribute("role", "tab"); t.setAttribute("aria-selected", String(tab === v)); t.dataset.tab = v; tabs.appendChild(t);
    });
    bar.append(bal, tabs); root.appendChild(bar);

    const note = h("p", "muted-small rw-note");
    if (!cloud() || !cloud().enabled) note.textContent = "Apex Credits need an APEX account, which is not set up in this copy. You can still browse and preview the Store.";
    else if (!cloud().status().signedIn) { note.textContent = "Sign in to earn and spend Apex Credits. You can still browse and preview the Store. "; note.appendChild(b("Sign in", "secondary", () => { apexOpenPage("settings"); })); }
    else if (cloud().linkState() !== "linked") { note.textContent = "Finish linking this device in Settings → Account & sync to see your credits. "; note.appendChild(b("Open Account & sync", "secondary", () => { apexOpenPage("settings"); })); }
    else if (!online()) note.textContent = d ? "Offline. Showing your last update; claiming and buying need a connection." : "Offline. Your rewards load when APEX is back online.";
    else if (load.state === "loading" && !d) note.textContent = "Loading your rewards…";
    else { const c = readCache(); if (d && c.at) { note.textContent = `Updated ${new Date(c.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}. Challenges count your synced records. `; note.appendChild(b("Refresh", "secondary", () => refresh({ force: true }))); } }
    root.appendChild(note);
    const msg = h("p", "form-message rw-msg", message); msg.id = "rwMsg"; msg.dataset.tone = tone; msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
    root.appendChild(msg);
    if (load.state === "error" && ready()) root.appendChild(stateBox("error",
      d ? "Could not update your rewards" : "Your rewards could not be loaded",
      (d ? "Showing your last update. " : "") + "Nothing was changed on your account. Check your connection and try again; if this keeps happening, the server said:",
      load.error));

    if (tab === "challenges" || tab === "history") {
      if (!d) {
        if (ready() && online() && (load.state === "loading" || load.state === "idle")) root.appendChild(skeleton());
        else if (!ready() || load.state !== "error") root.appendChild(h("p", "empty-state", tab === "challenges"
          ? (cloud() && cloud().enabled && cloud().status().signedIn ? "Your challenges appear here once this device is linked and online." : "Your challenges appear here once you are signed in.")
          : "Your history appears here once you are signed in."));
        if (tab === "challenges") root.appendChild(earnCard());
        return;
      }
    }
    if (tab === "challenges") {
      const monthly = Array.isArray(d.monthly) ? d.monthly : [];
      const all = d.daily.concat(d.weekly, monthly, d.milestones);
      if (!all.length) {
        root.appendChild(stateBox("empty", "No challenges are set up on the server",
          "The challenge list comes from supabase/apex-5.8.sql. Run it in the Supabase SQL Editor (docs/CLOUD-SETUP.md), then press Retry."));
        return;
      }
      const ready_n = all.filter(c => c.claimable).length;
      const fbar = h("div", "rw-filters");
      fbar.append(
        select("Duration", filters.duration, [["", "All durations"]].concat(DURATIONS), v => { filters.duration = v; render(); }),
        select("Tier", filters.tier, [["", "All tiers"]].concat(TIERS), v => { filters.tier = v; render(); }),
        select("Area", filters.area, [["", "All areas"]].concat([...new Set(all.map(c => c.domain))].map(a => [a, AREAS[a] || a])), v => { filters.area = v; render(); }),
        select("Status", filters.status, [["", "Any status"], ["ready", `Ready to claim (${ready_n})`], ["open", "In progress"], ["claimed", "Claimed"]], v => { filters.status = v; render(); }));
      root.appendChild(fbar);
      const keep = c => (!filters.duration || durationOf(c) === filters.duration) && (!filters.tier || tierOf(c) === filters.tier) &&
        (!filters.area || c.domain === filters.area) &&
        (!filters.status || (filters.status === "ready" ? c.claimable : filters.status === "claimed" ? c.claimed : !c.claimed && !c.claimable));
      const order = (a, z) => (z.claimable - a.claimable) || (a.claimed - z.claimed) || (TIERS.findIndex(t => t[0] === tierOf(a)) - TIERS.findIndex(t => t[0] === tierOf(z)));
      const show = (dur, title, list, note2) => { if (!filters.duration || filters.duration === dur) root.appendChild(section(title, list.filter(keep).sort(order).map(challengeCard), note2)); };
      show("short", "Short-term · today", d.daily, "A fresh set every day: one challenge per area and tier.");
      show("medium", "Medium-term · this week", d.weekly, "Resets on Monday. Fitness challenges reward consistency and rest, never extra volume.");
      if (!filters.duration || filters.duration === "long") {
        const ends = d.month_ends ? ` Ends ${new Date(d.month_ends + "T12:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.` : "";
        root.appendChild(section("Long-term · this month", monthly.filter(keep).sort(order).map(challengeCard), "Every monthly challenge is open all month and resets on the 1st." + ends,
          monthly.length ? null : "Monthly challenges appear once the 5.8 database update has been run."));
        root.appendChild(section("Long-term · milestones", d.milestones.filter(keep).sort(order).map(challengeCard), "Lifetime goals, claimed once. Some also unlock Store items for free."));
      }
      root.appendChild(earnCard());
    } else if (tab === "store") {
      if (!catalogue.length) {
        if (load.catalogueError && online()) root.appendChild(stateBox("error", "The Store could not be loaded", "Nothing was changed. The server said:", load.catalogueError));
        else if (!online()) root.appendChild(stateBox("empty", "The Store has not been loaded on this device yet", "It loads the first time APEX is online."));
        else { root.appendChild(skeleton()); if (!catalogueLoading) loadCatalogue().then(render); }
        return;
      }
      const KINDS = [["theme", "Colour themes", "Preview any theme before you buy it; previews are never saved."],
        ["accent", "Accent colours", "Changes only the highlight colour (buttons, bars, rings), on top of any theme."],
        ["clock", "Clock faces", "New faces for the Home clock. Digital faces show when the clock is digital, dial faces when it is analogue (Settings → Appearance)."],
        ["style", "UI styles", "Change the shape and feel of APEX."],
        ["font", "Heading fonts", "Page titles and card headings in a different typeface. Uses fonts already on your device, so it works offline."],
        ["icon", "App icons", "Changes the icon in the window, taskbar and browser tab. Android, iOS and installed web apps keep their home-screen icon."],
        ["badge", "Badges", "Shown on your player mark beside your level, on Home and here."],
        ["frame", "Frames", "A ring around your player mark."],
        ["analytics", "Advanced analytics", "Deeper insight built from your own records. Basic analytics always stay free."]];
      const fbar = h("div", "rw-filters");
      fbar.appendChild(select("Category", storeFilter.kind, [["", "All categories"]].concat(KINDS.filter(k => catalogue.some(i => i.kind === k[0])).map(k => [k[0], k[1]])), v => { storeFilter.kind = v; render(); }));
      const own = h("label", "rw-check"); const box = h("input"); box.type = "checkbox"; box.checked = storeFilter.owned;
      box.addEventListener("change", () => { storeFilter.owned = box.checked; render(); }); own.append(box, document.createTextNode(" Owned only"));
      fbar.appendChild(own);
      root.appendChild(fbar);
      KINDS.forEach(([kind, title, noteText]) => {
        if (storeFilter.kind && storeFilter.kind !== kind) return;
        const items = catalogue.filter(i => i.kind === kind && (!storeFilter.owned || owns(i.id)));
        if (!catalogue.some(i => i.kind === kind)) return;
        root.appendChild(section(title, items.map(itemCard), noteText, storeFilter.owned ? "You don’t own any of these yet." : null));
      });
    } else {
      const list = h("div", "card rw-history");
      if (!d.ledger.length) list.appendChild(h("p", "empty-state", "No credits yet. Claim a challenge to earn your first."));
      d.ledger.forEach(x => {
        const row = h("div");
        const left = h("span"); left.append(h("span", "", x.note || x.ref), h("br"), h("small", "", new Date(x.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " · " + ({ challenge: "challenge", milestone: "milestone", purchase: "purchase", grant: "starting grant" }[x.kind] || x.kind)));
        const right = h("span", x.amount > 0 ? "plus" : "minus");
        right.appendChild(ApexToken.amount(x.amount, { sign: true }));
        right.appendChild(h("small", "", ` → ${ApexToken.fmt(x.balance)}`));
        row.append(left, right); list.appendChild(row);
      });
      root.appendChild(list);
    }
  }
  function renderHeader() {
    const btn = $("headerCredits"); if (!btn) return;
    const d = data();
    btn.replaceChildren(ApexToken.svg(), document.createTextNode(d ? " " + ApexToken.fmt(d.balance) : " Rewards"));
    btn.title = d ? `${d.balance} Apex Credits — open the Apex Store` : "Apex Rewards and the Apex Store";
    btn.setAttribute("aria-label", d ? `${d.balance} Apex Credits. Open Rewards and the Apex Store` : "Apex Rewards and the Apex Store");
  }

  /* ---------- Settings: everything you own, in one place ---------- */
  function renderSettingsCard(root) {
    root = root || $("settingsRoot"); if (!root || !C()) return;
    const old = $("settingsRewards");
    const card = h("section", "card settings-section"); card.id = "settingsRewards";
    card.appendChild(h("h3", "", "Your cosmetics"));
    card.appendChild(h("p", "muted-small", "Rewards you own from the Apex Store. Your choices sync to your account. Locked ones can be previewed in the Store."));
    const e = C().get();
    [["style", "UI style", "Standard"], ["accent", "Accent colour", "Theme colour"], ["font", "Heading font", "Standard"], ["icon", "App icon", "Standard"],
     ["badge", "Badge", "None"], ["frame", "Frame", "None"]].forEach(([slot, label, noneName]) => {
      card.appendChild(h("p", "rw-status", label));
      const row = h("div", "theme-options"); row.setAttribute("role", "radiogroup"); row.setAttribute("aria-label", label);
      const opt = (id, name) => {
        const locked = id && !C().owns(slot, id);
        const o = h("button", "theme-option" + (locked ? " is-locked" : "")); o.type = "button";
        o.setAttribute("role", "radio"); o.setAttribute("aria-checked", String((e[slot] || "") === id)); o.dataset.slot = slot; o.dataset.value = id;
        o.append(name); if (locked) o.appendChild(h("span", "theme-lock", "🔒"));
        o.addEventListener("click", () => {
          if (locked) { apexOpenPage("rewards"); tab = "store"; storeFilter.kind = C().SLOTS[slot].kind; render(); return; }
          C().equip(slot, id); renderSettingsCard();
        });
        row.appendChild(o);
      };
      opt("", noneName);
      Object.entries(C().SLOTS[slot].items).forEach(([id, name]) => opt(id, name));
      card.appendChild(row);
    });
    if (old && old.parentNode) old.parentNode.replaceChild(card, old); else root.appendChild(card);
  }

  /* ---------- wiring ---------- */
  (function hooks() {
    const rs = window.renderSettings;
    if (typeof rs === "function") window.renderSettings = function () { rs.apply(this, arguments); try { renderSettingsCard(); } catch (e) { console.error(e); } };
    /* The page router is defined by an inline script after this file, so it
       is wrapped once the document has loaded: leaving the Rewards page by
       any route ends a preview. */
    const wrapRouter = () => {
      const open = window.apexOpenPage;
      if (typeof open !== "function" || open.__rewards) return;
      const wrapped = function (name) { if (name !== "rewards") endPreview(); return open.apply(this, arguments); };
      wrapped.__rewards = true; window.apexOpenPage = wrapped;
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wrapRouter); else wrapRouter();
    document.addEventListener("click", e => { if (e.target.closest && e.target.closest("[data-go-home],[data-open-page]:not([data-open-page='rewards'])")) endPreview(); }, true);
  })();
  /* ---------- when rewards are (re)loaded ---------- */
  let syncedTimer = null;
  const soon = (ms = 700) => { clearTimeout(syncedTimer); syncedTimer = setTimeout(() => refresh(), ms); };
  window.addEventListener("apex:synced", () => soon());
  window.addEventListener("apex:sync-complete", () => soon());
  window.addEventListener("online", () => soon(300));
  document.addEventListener("visibilitychange", () => { if (!document.hidden && ready() && Date.now() - load.at > 60000) soon(1500); });
  /* Signing in, linking the device, signing out or switching player. */
  let lastKey = null;
  if (cloud()) cloud().onStatus(st => {
    const key = `${!!st.signedIn}|${!!st.linked}|${signedInId() || ""}`;
    if (key === lastKey) return;
    const before = lastKey; lastKey = key;
    if (!st.signedIn || !st.linked) { load.state = "idle"; load.error = ""; if (before !== null) { message = ""; tone = ""; } endPreview(); applySaved(); renderHeader(); render(); return; }
    message = ""; tone = ""; soon(200);
  });

  window.ApexProgression = { refresh, render, owns, data, showTab: (t, kind) => { tab = t; if (kind !== undefined) storeFilter.kind = kind; render(); }, startPreview, endPreview, use, stopUsing, buy, claim,
                             applySaved, _fmt: fmt, _load: load, _filters: filters, _storeFilter: storeFilter };
  window.renderRewards = () => {
    render(); refresh();
    /* Count anything logged since the last sync. */
    if (ready() && online()) { try { cloud().syncNow("rewards"); } catch (e) {} }
  };
  applySaved(); renderHeader();
})();
