// @ts-check
/* A wants list (/Magic/Wants/<list id>): the trend of every want, next to your max price
 * ("Buy Price"), with the same notes as the cart (verdict.js) and the trend source switch.
 *  - "Cheapest EN": the cheapest English printing, also for wants with Expansion "Any".
 *  - "This printing": the chosen expansion's trend (foil trend for Foil: Yes). With several
 *    chosen expansions: the lowest trend of those sets, found by set name. A want with
 *    Expansion "Any" has no printing: it falls back to the cheapest English printing, and the
 *    note says so (owner's decision, same as a want's edit page).
 * Every want is looked up, whatever its max price or languages (owner's choice). The overview
 * box has the controls and diagnostics only, no totals (owner's choice). */
(function (root) {
  "use strict";
  const {
    parseEuro, cleanName, lookup, clearCache, getSettings, migrate, exclusionOf, renderOffBox, trackMinimized,
    offButton, settingsButton, trendSourceSwitch, minimizeButton, addMiniBar,
    cmcEl: el, removeMarks, annotateArticle, filteredLine,
  } = root.CMC;

  /** Only the page of one list, not the lists overview or the edit page of a want. @param {string} path */
  function isWantsListPage(path) {
    return /^\/[a-z]{2}\/Magic\/Wants\/\d+\/?$/.test(path);
  }

  /** Cardmarket product id hidden in the thumbnail tooltip (.../266627/266627.jpg). @param {Element} row */
  function productIdOf(row) {
    const m = row.innerHTML.match(/\/(\d{2,})\/\1\.(?:jpe?g|png|webp)/i);
    return m ? m[1] : null;
  }

  /**
   * Foil: Yes? The first Yes/No/Any column is "Foil?" (then Signed?, Altered?). Read from the
   * icon's name="yes", not the text, so it doesn't depend on the site language.
   * @param {Element} row
   */
  function wantsFoil(row) {
    const cell = row.querySelector("td.ternary-header");
    return !!(cell && cell.querySelector("[name='yes']"));
  }

  /**
   * The chosen expansions: one icon per set, its name in the tooltip (aria-label). "Any" has no
   * icon, so it gives []. Several icons: more than one expansion was chosen.
   * @param {Element} row @returns {string[]}
   */
  function expansionsOf(row) {
    const cell = row.querySelector("td.expansion");
    if (!cell) return [];
    const names = [...cell.querySelectorAll(".expansion-symbol")]
      .map((s) => (s.getAttribute("aria-label") || s.getAttribute("data-bs-original-title") || "").trim())
      .filter(Boolean);
    return [...new Set(names)];
  }

  /**
   * The wants in the desktop table. Cardmarket also renders a mobile copy (an accordion, not a
   * table), which is skipped so every want counts once.
   * A want with a chosen expansion links to /Products/Singles/<set>/<card>; with "Any" it links
   * to /Cards/<card>, and its thumbnail is just some printing of the card.
   * @param {Document} doc @returns {Want[]}
   */
  function parseWants(doc) {
    /** @type {Want[]} */
    const wants = [];
    for (const row of doc.querySelectorAll("table tbody tr")) {
      const nameCell = row.querySelector("td.name");
      if (!nameCell) continue;
      const link = nameCell.querySelector("a[href]");
      const href = link ? link.getAttribute("href") || "" : "";
      const amountCell = row.querySelector("td.amount");
      const qty = parseInt((amountCell && (amountCell.getAttribute("data-amount") || amountCell.textContent)) || "", 10);
      const priceCell = row.querySelector("td.buyPrice");
      wants.push({
        el: row, nameCell, priceCell,
        name: cleanName((link || nameCell).textContent),
        productId: productIdOf(row),
        specific: /\/Products\/Singles\//.test(href),
        expansions: expansionsOf(row),
        unitPrice: priceCell ? parseEuro(priceCell.textContent) : null,
        qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
        foil: wantsFoil(row),
      });
    }
    return wants;
  }

  /**
   * Overview box: switches, buttons and diagnostics (no totals: owner's choice).
   * @param {object} o
   * @param {TrendSource} o.source
   * @param {string} [o.status] instead of the results ("Looking up…", "No wants recognised…")
   * @param {number} [o.total] wants on the page
   * @param {number} [o.priced]
   * @param {number} [o.filtered] wants that are a printing from a skipped set
   * @param {{w: Want, reason: string}[]} [o.failed]
   */
  function renderOverview(o) {
    document.querySelectorAll(".cmc-overview").forEach((n) => n.remove());
    const title = "MTG wants check";
    const box = el("div", "cmc-overview");
    const head = el("div", "cmc-overview-head", title);
    const buttons = el("span", "cmc-head-buttons");
    buttons.append(minimizeButton(), offButton(restart));
    head.appendChild(buttons);
    box.append(head, trendSourceSwitch(o.source, restart));
    if (o.status) {
      box.appendChild(el("div", null, o.status));
      addMiniBar(box, "Wants", o.total ? "Checking…" : "No wants");
    } else {
      box.appendChild(el("div", null, `Priced ${o.priced} of ${o.total} wants`));
      const filtered = filteredLine(o.filtered);
      if (filtered) box.appendChild(filtered);
      const failed = o.failed || [];
      if (failed.length) {
        box.appendChild(el("div", "cmc-muted", `Couldn't be priced (${failed.length}):`));
        const list = el("ul", "cmc-list");
        for (const { w, reason } of failed) {
          const li = el("li", "cmc-muted", `${w.name}: ${reason}`);
          li.style.cursor = "pointer";
          li.onclick = () => w.el.scrollIntoView({ behavior: "smooth", block: "center" });
          list.appendChild(li);
        }
        box.appendChild(list);
      }
      addMiniBar(box, "Wants", `${o.priced} priced`);
    }
    const refresh = el("button", "cmc-btn cmc-refresh", "Refresh prices");
    refresh.onclick = async () => { await clearCache(); run(); };
    box.append(refresh, " ", settingsButton());
    document.body.appendChild(box);
  }

  /**
   * "no trend" at the max price and why under the name (none of the chosen sets has a trend).
   * @param {Want} w @param {string} why @param {string} [hover]
   */
  function noTrendNote(w, why, hover) {
    w.nameCell.classList.add("cmc-name-cell");
    const note = el("div", "cmc-note cmc-name-note cmc-muted", why);
    if (hover) note.title = hover;
    w.nameCell.appendChild(note);
    if (w.priceCell) w.priceCell.appendChild(el("div", "cmc-note cmc-price-note cmc-muted", "no trend"));
  }

  /** "This printing" with chosen expansions but no product link (several sets): priced by set name. @param {Want} w */
  const bySets = (w) => !w.specific && w.expansions.length > 0;

  /** "the 3 chosen sets" / "the chosen set". @param {Want} w */
  const chosenSets = (w) => (w.expansions.length === 1 ? "the chosen set" : `the ${w.expansions.length} chosen sets`);

  /**
   * Hover text for "1 of 3 not found": which sets, and why. @param {MissingSet[]} missing @param {boolean} foil
   */
  function missingText(missing, foil) {
    const notFound = missing.filter((m) => m.why === "not found").map((m) => m.set);
    const noTrend = missing.filter((m) => m.why === "no trend").map((m) => m.set);
    return [
      notFound.length ? `Not found: ${notFound.join(", ")}` : "",
      noTrend.length ? `${foil ? "No foil trend" : "No trend"}: ${noTrend.join(", ")}` : "",
    ].filter(Boolean).join("\n");
  }

  /**
   * Max price above the trend (strictly, in whole cents): "⚠️" left of the difference,
   * "⚠️ ▲ 3,00 €" (owner's wish: just the emoji). The ▲ already says "over" without colour.
   * @param {Want} w @param {number} trend
   */
  function warnIfOver(w, trend) {
    if (w.unitPrice == null || Math.round(w.unitPrice * 100) <= Math.round(trend * 100)) return;
    const line = w.priceCell && w.priceCell.querySelector(".cmc-price-note .cmc-diff");
    if (!line) return;
    const warn = el("span", "cmc-over-warn", "⚠️");
    warn.title = "Your max price is above the trend";
    line.prepend(warn, " ");
  }

  let running = false;
  let again = false; // set while running: stop the current check and start over

  /** Re-check now; if a check is running, it stops early and runs again. */
  function restart() {
    if (running) again = true;
    else run();
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      again = false;
      // Not the list (e.g. a want's edit page, which wantedit.js handles): leave the page alone.
      if (!isWantsListPage(root.location.pathname)) return;
      removeMarks();
      // Turned off: nothing is parsed or looked up, only the "On" button is shown.
      const settings = await getSettings();
      trackMinimized(settings);
      if (!settings.enabled) { renderOffBox(restart); return; }
      const source = settings.trendSource;
      const byPrinting = source === "printing";
      const wants = parseWants(document);
      if (!wants.length) {
        renderOverview({ source, status: "No wants recognised on this page. Cardmarket's layout may differ: send a copy of the page so the parser can be fixed." });
        return;
      }
      renderOverview({ source, total: wants.length, status: "Looking up trend prices…" });

      /** @type {{w: Want, p: TrendInfo | null}[]} */
      const done = [];
      /** @type {{w: Want, reason: string}[]} */
      const failed = [];
      for (const w of wants) {
        if (again) return; // settings changed mid-check: finally{} starts a fresh run
        const sets = byPrinting && bySets(w) ? w.expansions : undefined;
        // "This printing" with Expansion "Any": no printing to price, so the cheapest English one.
        const fallback = byPrinting && !w.specific && !sets;
        if (byPrinting && !fallback && !sets && !w.productId) { failed.push({ w, reason: "printing unknown (no product ID)" }); done.push({ w, p: null }); continue; }
        /** @type {TrendInfo | null} */
        let p = null;
        try {
          p = await lookup(w.productId, w.name, { source: fallback ? "cheapestEnglish" : source, foil: w.foil, exclude: exclusionOf(settings), anyPrinting: !w.specific, sets });
          if (p && fallback) p.noPrintingChosen = true;
        } catch (e) {
          console.warn("[CMC] lookup failed", w.name, e);
          failed.push({ w, reason: "lookup error, try Refresh" });
          continue;
        }
        if (!p) failed.push({ w, reason: !byPrinting || fallback ? "no English trend found" : sets ? `no trend in ${chosenSets(w)}` : w.foil ? "no foil trend for this printing" : "no trend for this printing" });
        done.push({ w, p });
      }

      removeMarks();
      for (const { w, p } of done) {
        const sets = byPrinting && bySets(w);
        if (sets && !p) noTrendNote(w, `No trend in ${chosenSets(w)}`, `Chosen: ${w.expansions.join(", ")}`);
        // Your max price vs trend, like the cart's price vs trend, but never green: a low max price is no bargain.
        else {
          const fallback = byPrinting && !w.specific && !sets;
          annotateArticle(w, p || undefined, fallback ? "cheapestEnglish" : source, w.nameCell, w.priceCell, { green: false });
          if (p) warnIfOver(w, p.trend);
          // "1 of 3 not found": hovering says which (owner's wish).
          const note = w.nameCell.querySelector(".cmc-name-note");
          // Keeps the "N cheaper filtered" hover annotateArticle may have set.
          if (p && p.missingSets && p.missingSets.length && note) {
            const n = /** @type {HTMLElement} */ (note);
            n.title = [missingText(p.missingSets, w.foil), n.title].filter(Boolean).join("\n");
          }
        }
      }
      renderOverview({
        source, total: wants.length, failed,
        priced: done.filter((d) => d.p).length,
        filtered: done.filter((d) => d.p && d.p.filteredSet).length,
      });
    } finally {
      running = false;
      if (again) { again = false; run(); }
    }
  }

  root.CMC = Object.assign(root.CMC, { runWants: run, parseWants, isWantsListPage });
  if (!root.CMC_NO_AUTORUN) {
    run();
    // Settings changed (here or in another tab): check again, except when only the box was
    // minimized or restored (onoff.js shows that without a new check) or the % changed.
    if (typeof browser !== "undefined") browser.storage.onChanged.addListener((c) => {
      if (!c.settings) return;
      // recommendPct is only used on a want's edit page.
      const strip = (/** @type {unknown} */ v) => JSON.stringify({ ...migrate(v), minimized: false, recommendPct: 0 });
      if (strip(c.settings.oldValue) !== strip(c.settings.newValue)) restart();
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
