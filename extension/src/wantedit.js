// @ts-check
/* A want's edit page (/Magic/Wants/<list id>/<want id>): the trend under the Buy Price field,
 * the difference with the Buy Price you typed, and a "Recommended" buy price (trend minus
 * settings.recommendPct %, rounded down to the cent) with a "Use" button that fills it in.
 *  - "Cheapest EN": the cheapest English printing, whatever is chosen under Expansion.
 *  - "This printing": the chosen printing (foil trend for Foil? Yes); with several chosen, the
 *    lowest of exactly those printings (the page has their product ids). Expansion "Any": the
 *    cheapest English printing, and a note says so (owner's decision).
 * Changing Expansion or Foil? looks the trend up again (cached); typing a Buy Price only redraws.
 * Nothing on Cardmarket is saved: you still click Cardmarket's own "Save changes". */
(function (root) {
  "use strict";
  const {
    parseEuro, cleanName, lookup, clearCache, getSettings, saveSettings, migrate, exclusionOf, renderOffBox, trackMinimized,
    offButton, settingsButton, trendSourceSwitch, minimizeButton, addMiniBar, priceNote, trendSetText, filteredSetsText, fmtEuro: fmt,
    validRecommendPct, recommendedPrice, cmcEl: el, removeMarks, filteredSetNote,
  } = root.CMC;

  /** A want's edit page: a list id, then the want's own id. @param {string} path */
  function isWantEditPage(path) {
    return /^\/[a-z]{2}\/Magic\/Wants\/\d+\/[\w-]+\/?$/.test(path);
  }

  /**
   * The chosen printings in the Expansion field. Cardmarket's picker is its own widget over a
   * hidden <select multiple>: a chosen entry is a selected <option> and a link with data-val in
   * the widget. Both are read, so it works whichever of them Cardmarket updates first.
   * @param {Element} box #WantsExpansion @returns {Set<string>} product ids
   */
  function chosenIds(box) {
    const ids = new Set();
    for (const o of box.querySelectorAll("select option")) if (/** @type {HTMLOptionElement} */ (o).selected) ids.add(o.getAttribute("value") || "");
    for (const a of box.querySelectorAll(".selected-item[data-val]")) ids.add(a.getAttribute("data-val") || "");
    ids.delete("");
    return ids;
  }

  /**
   * The form as it is right now (it can change while the page is open).
   * @param {Document} doc @returns {WantEdit | null} null when the fields aren't found
   */
  function parseWantEdit(doc) {
    const expansion = doc.getElementById("WantsExpansion");
    const priceGroup = doc.getElementById("WantsWishPrice");
    const priceInput = /** @type {HTMLInputElement | null} */ (priceGroup && priceGroup.querySelector("input[name='wishPrice']"));
    if (!expansion || !priceGroup || !priceInput) return null;
    /** @type {{id: string, set: string}[]} */
    const printings = [];
    for (const o of expansion.querySelectorAll("select option")) {
      const id = o.getAttribute("value") || "";
      const li = expansion.querySelector(`li[data-option-value='${id}'] .fullExpansionName-span`);
      const set = cleanName((li || o).textContent);
      if (/^\d+$/.test(id)) printings.push({ id, set });
    }
    const chosen = chosenIds(expansion);
    const foil = /** @type {HTMLSelectElement | null} */ (doc.getElementById("isFoil"));
    // The card name is only a fallback (a product id finds the card): "Edit Card - <name>".
    const h1 = doc.querySelector("h1");
    const title = h1 ? cleanName(h1.textContent) : "";
    return {
      name: title.includes(" - ") ? title.slice(title.indexOf(" - ") + 3) : title,
      printings,
      chosen: printings.filter((p) => chosen.has(p.id)),
      foil: !!foil && foil.value === "Y",
      buyPrice: priceInput.value.trim() ? parseEuro(priceInput.value) : null,
      priceGroup, priceInput,
    };
  }

  /** What to look up for the form, and whether the note must say "no printing selected". @param {WantEdit} f @param {Settings} s */
  function lookupFor(f, s) {
    const byPrinting = s.trendSource === "printing";
    const one = f.chosen.length === 1 ? f.chosen[0] : null;
    /** @type {LookupOptions} */
    const opts = { source: s.trendSource, foil: f.foil, exclude: exclusionOf(s) };
    if (!f.chosen.length) {
      // Expansion "Any": any printing's id finds the card; "This printing" falls back to cheapest EN.
      return { id: f.printings.length ? f.printings[0].id : null, opts: { ...opts, source: /** @type {TrendSource} */ ("cheapestEnglish"), anyPrinting: true }, fallback: byPrinting };
    }
    if (one) return { id: one.id, opts, fallback: false };
    // Several chosen: "This printing" takes the lowest of them; "Cheapest EN" only needs the card.
    return { id: f.chosen[0].id, opts: byPrinting ? { ...opts, printings: f.chosen } : { ...opts, anyPrinting: true }, fallback: false };
  }

  /** @type {{p: TrendInfo | null, fallback: boolean, error: boolean} | null} the last lookup's result (null while looking up) */
  let result = null;
  /** @type {Settings | null} */
  let settings = null;
  let lastKey = "";
  let generation = 0; // a newer lookup makes older ones drop their result

  /** Why there is no trend, under the field. @param {WantEdit} f @param {boolean} byPrinting @param {boolean} fallback */
  function noTrendWhy(f, byPrinting, fallback) {
    if (!byPrinting || fallback) return "No English trend price found";
    if (f.chosen.length > 1) return `No ${f.foil ? "foil " : ""}trend for the ${f.chosen.length} chosen printings`;
    return f.foil ? "No foil trend for this printing" : "No trend for this printing";
  }

  /** Hover text for "1 of 3 not found". @param {MissingSet[]} missing @param {boolean} foil */
  function missingText(missing, foil) {
    const notFound = missing.filter((m) => m.why === "not found").map((m) => m.set);
    const noTrend = missing.filter((m) => m.why === "no trend").map((m) => m.set);
    return [
      notFound.length ? `Not found: ${notFound.join(", ")}` : "",
      noTrend.length ? `${foil ? "No foil trend" : "No trend"}: ${noTrend.join(", ")}` : "",
    ].filter(Boolean).join("\n");
  }

  /** Fills in the recommended price in the field's own format (comma if you typed one), as if typed. @param {HTMLInputElement} input @param {number} price */
  function fillPrice(input, price) {
    const v = price.toFixed(2);
    input.value = input.value.includes(",") ? v.replace(".", ",") : v;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /** Draws the lines under the Buy Price field and the box's summary from `result` and the form. */
  function render() {
    document.querySelectorAll(".cmc-want-edit").forEach((n) => n.remove());
    const f = parseWantEdit(document);
    if (!f || !settings) return;
    const byPrinting = settings.trendSource === "printing";
    const pct = settings.recommendPct;
    const wrap = el("div", "cmc-want-edit");
    let summary = "Checking…";
    if (!result) {
      wrap.appendChild(el("div", "cmc-note cmc-muted", "Looking up the trend…"));
    } else if (!result.p) {
      wrap.appendChild(el("div", "cmc-note cmc-price-note cmc-muted", "no trend"));
      wrap.appendChild(el("div", "cmc-note cmc-muted", result.error ? "Lookup failed, try Refresh prices" : noTrendWhy(f, byPrinting, result.fallback)));
      summary = "No trend";
    } else {
      const p = result.p;
      const note = priceNote(f.buyPrice, p.trend, { green: false, labelsFirst: true });
      // Buy Price above the trend (whole cents): ⚠️ left of the difference, like the wants list.
      const diff = note.querySelector(".cmc-diff");
      if (diff && f.buyPrice != null && Math.round(f.buyPrice * 100) > Math.round(p.trend * 100)) {
        const warn = el("span", "cmc-over-warn", "⚠️");
        warn.title = "Your buy price is above the trend";
        diff.prepend(warn, " ");
      }
      // "Recommended" on its own line below the trend (owner's wish), same format.
      const rec = recommendedPrice(p.trend, pct);
      const recLine = el("div", "cmc-line cmc-recommend");
      recLine.title = `Trend minus ${pct}%, rounded down to the cent`;
      recLine.append(el("span", "cmc-suffix", "Recommended"), " ", el("span", "cmc-amount", fmtCardmarket(rec)));
      const use = /** @type {HTMLButtonElement} */ (el("button", "cmc-btn cmc-use", "Use"));
      use.type = "button"; // inside Cardmarket's form: must not submit it
      use.title = "Put this in Buy Price (then click Save changes)";
      use.onclick = (e) => { e.preventDefault(); fillPrice(f.priceInput, rec); };
      recLine.append(" ", use);
      note.appendChild(recLine);
      wrap.appendChild(note);

      const from = el("div", "cmc-note cmc-from");
      const link = /** @type {HTMLAnchorElement} */ (el("a", "cmc-link", trendSetText(p)));
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener";
      from.append("(Trend from: ", link, ")");
      const hover = [p.missingSets && p.missingSets.length ? missingText(p.missingSets, f.foil) : "", filteredSetsText(p)].filter(Boolean).join("\n");
      if (hover) from.title = hover;
      wrap.appendChild(from);
      if (result.fallback) wrap.appendChild(el("div", "cmc-note cmc-muted cmc-fallback-note", "No printing selected, using lowest EN printing as trend"));
      if (p.filteredSet) wrap.appendChild(filteredSetNote(p.filteredSet));
      summary = `Trend ${fmt(p.trend)}`;
    }
    f.priceGroup.after(wrap);
    updateBox(summary, result && result.p ? `Trend ${fmt(result.p.trend)} · Recommended ${fmt(recommendedPrice(result.p.trend, pct))}` : result ? "No trend" : "Looking up the trend…");
  }

  /** Euros as Cardmarket shows them ("7,50 €"), like the lines from priceNote. @param {number} n */
  const fmtCardmarket = (n) => n.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

  /** Status line and minimized summary, changed in place (the % field must keep its focus). @param {string} mini @param {string} status */
  function updateBox(mini, status) {
    const box = document.querySelector(".cmc-overview");
    if (!box) return;
    const s = box.querySelector(".cmc-mini-summary");
    if (s) s.textContent = mini;
    const st = box.querySelector(".cmc-status");
    if (st) st.textContent = status;
  }

  /**
   * "Recommended: [25] % under trend": saved as you type (only whole numbers 0–99; anything
   * else is marked and not saved). @param {number} pct
   */
  function pctRow(pct) {
    const row = el("label", "cmc-pct-row");
    const input = /** @type {HTMLInputElement} */ (el("input", "cmc-pct"));
    Object.assign(input, { type: "number", min: "0", max: "99", step: "1", value: String(pct) });
    input.setAttribute("aria-label", "Recommended buy price: % under trend");
    input.oninput = async () => {
      const v = input.value.trim() === "" ? NaN : Number(input.value);
      const ok = validRecommendPct(v);
      input.classList.toggle("cmc-invalid", !ok);
      input.title = ok ? "" : "A whole number from 0 to 99";
      if (!ok) return;
      const s = await getSettings();
      if (s.recommendPct !== v) await saveSettings({ ...s, recommendPct: v });
      if (settings) settings.recommendPct = v;
      render();
    };
    row.append("Recommended: ", input, " % under trend");
    row.title = "Recommended buy price = trend minus this %, rounded down to the cent";
    return row;
  }

  /** @param {Settings} s */
  function renderOverview(s) {
    document.querySelectorAll(".cmc-overview").forEach((n) => n.remove());
    const title = "MTG want check";
    const box = el("div", "cmc-overview");
    const head = el("div", "cmc-overview-head", title);
    const buttons = el("span", "cmc-head-buttons");
    buttons.append(minimizeButton(), offButton(restart));
    head.appendChild(buttons);
    box.append(head, trendSourceSwitch(s.trendSource, restart), pctRow(s.recommendPct), el("div", "cmc-status", "Looking up the trend…"));
    addMiniBar(box, "Want", "Checking…");
    const refresh = el("button", "cmc-btn cmc-refresh", "Refresh prices");
    refresh.onclick = async () => { await clearCache(); lastKey = ""; await check(); };
    box.append(refresh, " ", settingsButton());
    document.body.appendChild(box);
  }

  /** Looks the trend up again if Expansion, Foil? or the settings changed since the last one. */
  async function check() {
    const f = parseWantEdit(document);
    if (!f || !settings) return;
    const s = settings;
    const { id, opts, fallback } = lookupFor(f, s);
    const key = JSON.stringify([id, opts, fallback]);
    if (key === lastKey) { render(); return; }
    lastKey = key;
    const mine = ++generation;
    result = null;
    render();
    /** @type {TrendInfo | null} */
    let p = null;
    let error = false;
    try {
      p = await lookup(id, f.name, opts);
    } catch (e) {
      console.warn("[CMC] lookup failed", f.name, e);
      error = true;
      lastKey = ""; // try again on the next change
    }
    if (mine !== generation) return; // the form changed meanwhile: a newer lookup draws
    result = { p, fallback, error };
    render();
  }

  let active = false; // checks only while on (and on this page)
  let watching = false;

  /** Recheck after a change in the form; Cardmarket's picker can change many nodes at once. */
  let timer = /** @type {any} */ (0);
  function soon() {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(() => { check(); }, 150);
  }

  /** Follows Expansion, Foil? and Buy Price. Set up once. */
  function watch() {
    if (watching) return;
    watching = true;
    const expansion = document.getElementById("WantsExpansion");
    if (expansion) {
      expansion.addEventListener("change", soon);
      new MutationObserver(soon).observe(expansion, { subtree: true, childList: true, attributes: true, attributeFilter: ["selected", "class", "data-val"] });
    }
    const foil = document.getElementById("isFoil");
    if (foil) foil.addEventListener("change", soon);
    const price = document.querySelector("#WantsWishPrice input[name='wishPrice']");
    if (price) price.addEventListener("input", () => { if (active) render(); });
  }

  let running = false;
  let again = false;
  function restart() {
    if (running) again = true;
    else run();
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      again = false;
      if (!isWantEditPage(root.location.pathname)) return;
      removeMarks();
      active = false;
      lastKey = "";
      generation++;
      const s = await getSettings();
      settings = s;
      trackMinimized(s);
      if (!s.enabled) { renderOffBox(restart); return; }
      if (!parseWantEdit(document)) {
        renderOverview(s);
        updateBox("Not recognised", "The Buy Price or Expansion field wasn't found. Cardmarket's layout may differ: send a copy of the page so it can be fixed.");
        return;
      }
      active = true;
      renderOverview(s);
      watch();
      await check();
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  root.CMC = Object.assign(root.CMC, { runWantEdit: run, parseWantEdit, isWantEditPage });
  if (!root.CMC_NO_AUTORUN) {
    run();
    // Settings changed (here or in another tab): only the % → redraw (no lookup, and the box
    // stays so its field keeps focus); only minimized → onoff.js handles it; else check again.
    if (typeof browser !== "undefined") browser.storage.onChanged.addListener((c) => {
      if (!c.settings) return;
      const strip = (/** @type {unknown} */ v) => JSON.stringify({ ...migrate(v), minimized: false, recommendPct: 0 });
      const before = migrate(c.settings.oldValue);
      const after = migrate(c.settings.newValue);
      if (strip(c.settings.oldValue) !== strip(c.settings.newValue)) restart();
      else if (before.recommendPct !== after.recommendPct && settings && active) {
        settings.recommendPct = after.recommendPct;
        const input = /** @type {HTMLInputElement | null} */ (document.querySelector(".cmc-pct"));
        if (input && document.activeElement !== input) input.value = String(after.recommendPct);
        render();
      }
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
