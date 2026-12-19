// A want's edit page (real-want-edit.html): Athreos, God of Passage with three printings in the
// Expansion field (Secret Lair 440293, Mystery Booster 422666, Journey into Nyx 266627), none
// chosen (Expansion "Any"), Foil? Any, Buy Price 7.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, loadPage, fakeBrowser, fakeScryfall, print, printing, text, WANTS_SCRIPTS } = require("./helpers");

const URL = "https://www.cardmarket.com/en/Magic/Wants/123/6a590f6cb5828";
const SLD = "440293", MB1 = "422666", JOU = "266627";
const plain = (v) => JSON.parse(JSON.stringify(v));

/**
 * Fake Scryfall: SLD 12 (foil 20), MB1 6 (no foil trend), JOU 5 (foil 9); the cheapest English
 * printing of the card is 4 in "Cheap Set".
 */
function scryfall(over = {}, prints) {
  return fakeScryfall({
    byProductId: {
      [SLD]: printing("athreos", 12, 20, "Secret Lair Drop"),
      [MB1]: printing("athreos", 6, null, "Mystery Booster"),
      [JOU]: printing("athreos", 5, 9, "Journey into Nyx"),
      ...over,
    },
    prints: { athreos: prints || [print(4, "Cheap Set"), print(5, "Journey into Nyx")] },
  });
}

/** The page, with `chosen` product ids picked in the Expansion field and Foil? set. */
function editPage({ settings = {}, fetch = scryfall(), chosen = [], foil = "0", via = "both" } = {}) {
  const browser = fakeBrowser({ settings });
  const w = loadPage(fixture("real-want-edit.html"), WANTS_SCRIPTS, fetch, { browser, url: URL });
  choose(w, chosen, via);
  w.document.getElementById("isFoil").value = foil;
  return { w, fetch, browser };
}

/**
 * Picks printings like Cardmarket's widget: a selected <option> and/or a link with data-val.
 * @param {"both" | "select" | "widget"} via
 */
function choose(w, ids, via = "both") {
  const box = w.document.getElementById("WantsExpansion");
  for (const o of box.querySelectorAll("select option")) o.selected = via !== "widget" && ids.includes(o.value);
  box.querySelectorAll(".selected-item[data-val]").forEach((a) => a.remove());
  if (via !== "select") {
    for (const id of ids) {
      const a = w.document.createElement("a");
      a.className = "selected-item";
      a.setAttribute("data-val", id);
      box.querySelector(".list-item-template").after(a);
    }
  }
}

const until = async (cond) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(cond(), "timed out"); };
/** The lines under Buy Price, e.g. "⚠️ ▲ 3,00 € / Trend 4,00 € / Recommended 3,00 € Use". */
const lines = (w) => {
  const n = w.document.querySelector(".cmc-want-edit .cmc-price-note");
  return n ? [...n.children].map(text).join(" / ") || text(n) : "";
};
const notes = (w) => [...w.document.querySelectorAll(".cmc-want-edit > .cmc-note:not(.cmc-price-note)")].map(text);
const priceInput = (w) => w.document.querySelector("#WantsWishPrice input[name='wishPrice']");
const typePrice = (w, v) => { priceInput(w).value = v; priceInput(w).dispatchEvent(new w.Event("input", { bubbles: true })); };

test("want edit page: only /Wants/<list>/<want>, not the list itself or the wizard", () => {
  const { isWantEditPage } = loadPage("<body></body>", WANTS_SCRIPTS, null).CMC;
  assert.equal(isWantEditPage("/en/Magic/Wants/24740606/6a590f6cb582885a07043690"), true);
  assert.equal(isWantEditPage("/de/Magic/Wants/24740606/6a590f6cb582885a07043690/"), true);
  assert.equal(isWantEditPage("/en/Magic/Wants/24740606"), false);
  assert.equal(isWantEditPage("/en/Magic/Wants"), false);
  assert.equal(isWantEditPage("/en/Magic/Wants/ShoppingWizard/Results/abc"), false);
});

test("want edit page: the form is read with every printing, the chosen ones, foil and buy price", () => {
  const { w } = editPage();
  const f = w.CMC.parseWantEdit(w.document);
  assert.equal(f.name, "Athreos, God of Passage");
  assert.deepEqual(plain(f.printings), [
    { id: SLD, set: "Secret Lair Drop Series" }, { id: MB1, set: "Mystery Booster" }, { id: JOU, set: "Journey into Nyx" },
  ]);
  assert.deepEqual(plain(f.chosen), [], "Expansion: Any");
  assert.equal(f.foil, false);
  assert.equal(f.buyPrice, 7);
  // Picked in either the hidden select or Cardmarket's widget.
  choose(w, [JOU], "select");
  assert.deepEqual(plain(w.CMC.parseWantEdit(w.document).chosen.map((p) => p.id)), [JOU]);
  choose(w, [SLD, MB1], "widget");
  assert.deepEqual(plain(w.CMC.parseWantEdit(w.document).chosen.map((p) => p.id)), [SLD, MB1]);
  w.document.getElementById("isFoil").value = "Y";
  assert.equal(w.CMC.parseWantEdit(w.document).foil, true);
});

test("recommended buy price: trend minus the %, rounded down to the cent", () => {
  const { recommendedPrice } = loadPage("<body></body>", ["settings.js"], null).CMC;
  assert.equal(recommendedPrice(10, 25), 7.5, "owner's example");
  assert.equal(recommendedPrice(10.01, 25), 7.5, "7,5075 -> 7,50, never rounded up");
  assert.equal(recommendedPrice(0.99, 25), 0.74);
  assert.equal(recommendedPrice(4.2, 10), 3.78, "no float noise (4.2 * 0.9 = 3.7800000000000002)");
  assert.equal(recommendedPrice(10, 0), 10);
  assert.equal(recommendedPrice(10, 99), 0.1);
});

test("recommendPct setting: 25 by default, only whole numbers 0–99 are kept", () => {
  const { migrate, DEFAULTS, validRecommendPct } = loadPage("<body></body>", ["settings.js"], null).CMC;
  assert.equal(DEFAULTS.recommendPct, 25);
  assert.equal(migrate({}).recommendPct, 25);
  assert.equal(migrate({ recommendPct: 30 }).recommendPct, 30);
  assert.equal(migrate({ recommendPct: 0 }).recommendPct, 0);
  for (const bad of [100, -1, 2.5, "30", null, NaN]) assert.equal(migrate({ recommendPct: bad }).recommendPct, 25, String(bad));
  assert.equal(validRecommendPct(99), true);
});

test("want edit page, cheapest EN: trend, difference and recommended price under Buy Price", async () => {
  const { w, fetch } = editPage();
  await w.CMC.runWantEdit();
  // Buy Price 7 vs trend 4: ⚠️ ▲ 3 over; recommended 4 × 0,75 = 3.
  assert.equal(lines(w), "⚠️ ▲ 3,00 € / Trend 4,00 € / Recommended 3,00 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Cheap Set)"]);
  // Right under Cardmarket's Buy Price field.
  assert.equal(w.document.getElementById("WantsWishPrice").nextElementSibling.className, "cmc-want-edit");
  // "Any": some printing's product id finds the card.
  assert.ok(fetch.calls.includes(`/cards/cardmarket/${SLD}`));
  const box = text(w.document.querySelector(".cmc-overview"));
  assert.ok(box.includes("Trend € 4,00 · Recommended € 3,00"), box);
  assert.equal(text(w.document.querySelector(".cmc-mini-summary")), "Trend € 4,00");
});

test("want edit page, cheapest EN: one chosen printing from a skipped set gets the filtered-set warning", async () => {
  const memo = { ...printing("athreos", 50, null, "World Champs"), set: "wc97", set_type: "memorabilia" };
  const { w } = editPage({ fetch: scryfall({ [JOU]: memo }), chosen: [JOU] });
  await w.CMC.runWantEdit();
  assert.equal(lines(w), "⚠️ ▲ 3,00 € / Trend 4,00 € / Recommended 3,00 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Cheap Set)", "⚠️ World Champs (filtered set)"]);
});

test("want edit page, this printing, 'Any': the cheapest EN printing, with the owner's note", async () => {
  const { w } = editPage({ settings: { trendSource: "printing" } });
  await w.CMC.runWantEdit();
  assert.equal(lines(w), "⚠️ ▲ 3,00 € / Trend 4,00 € / Recommended 3,00 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Cheap Set)", "No printing selected, using lowest EN printing as trend"]);
});

test("want edit page, this printing: one chosen printing gets its own trend (foil trend for Foil? Yes)", async () => {
  const p = editPage({ settings: { trendSource: "printing" }, chosen: [JOU] });
  await p.w.CMC.runWantEdit();
  assert.equal(lines(p.w), "⚠️ ▲ 2,00 € / Trend 5,00 € / Recommended 3,75 € Use");
  assert.deepEqual(notes(p.w), ["(Trend from: Journey into Nyx)"]);
  assert.deepEqual(p.fetch.calls, [`/cards/cardmarket/${JOU}`]);

  const f = editPage({ settings: { trendSource: "printing" }, chosen: [JOU], foil: "Y" });
  await f.w.CMC.runWantEdit();
  assert.equal(lines(f.w), "▼ 2,00 € / Trend 9,00 € / Recommended 6,75 € Use");
  assert.deepEqual(notes(f.w), ["(Trend from: Journey into Nyx, foil)"]);

  // Mystery Booster has no foil trend: no fallback, no recommended price.
  const n = editPage({ settings: { trendSource: "printing" }, chosen: [MB1], foil: "Y" });
  await n.w.CMC.runWantEdit();
  assert.equal(text(n.w.document.querySelector(".cmc-want-edit")), "no trendNo foil trend for this printing");
  assert.equal(n.w.document.querySelectorAll(".cmc-use").length, 0);
});

test("want edit page, this printing: several chosen -> the lowest of exactly those printings", async () => {
  const { w, fetch } = editPage({ settings: { trendSource: "printing" }, chosen: [SLD, MB1] });
  await w.CMC.runWantEdit();
  // JOU (5) isn't chosen, so Mystery Booster (6) is the lowest.
  assert.equal(lines(w), "⚠️ ▲ 1,00 € / Trend 6,00 € / Recommended 4,50 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Mystery Booster, lowest of 2 sets)"]);
  assert.deepEqual(fetch.calls.sort(), [`/cards/cardmarket/${MB1}`, `/cards/cardmarket/${SLD}`].sort());
});

test("want edit page, this printing, several chosen: missing ones are counted and named on hover", async () => {
  const fetch = scryfall({ [SLD]: undefined });
  const { w } = editPage({ settings: { trendSource: "printing" }, fetch, chosen: [SLD, MB1, JOU], foil: "Y" });
  await w.CMC.runWantEdit();
  // Foil: SLD unknown to Scryfall, MB1 without foil trend, JOU 9.
  assert.equal(lines(w), "▼ 2,00 € / Trend 9,00 € / Recommended 6,75 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Journey into Nyx, foil, 2 of 3 not found)"]);
  assert.equal(w.document.querySelector(".cmc-want-edit .cmc-from").title, "Not found: Secret Lair Drop Series\nNo foil trend: Mystery Booster");

  const fetch2 = scryfall({ [SLD]: printing("athreos", 12, null, "Secret Lair Drop") });
  const both = editPage({ settings: { trendSource: "printing" }, fetch: fetch2, chosen: [SLD, MB1], foil: "Y" });
  await both.w.CMC.runWantEdit();
  assert.equal(text(both.w.document.querySelector(".cmc-want-edit")), "no trendNo foil trend for the 2 chosen printings");
});

test("want edit page, cheapest EN with several chosen: still the cheapest English printing", async () => {
  const { w } = editPage({ chosen: [SLD, MB1] });
  await w.CMC.runWantEdit();
  assert.equal(lines(w), "⚠️ ▲ 3,00 € / Trend 4,00 € / Recommended 3,00 € Use");
  assert.deepEqual(notes(w), ["(Trend from: Cheap Set)"]);
});

test("want edit page: no Buy Price -> only the trend and the recommended price", async () => {
  const { w } = editPage();
  priceInput(w).value = "";
  await w.CMC.runWantEdit();
  assert.equal(lines(w), "Trend 4,00 € / Recommended 3,00 € Use");
});

test("want edit page: typing a Buy Price updates the difference without a lookup", async () => {
  const { w, fetch } = editPage();
  await w.CMC.runWantEdit();
  const calls = fetch.calls.length;
  typePrice(w, "3,5");
  assert.equal(lines(w), "▼ 0,50 € / Trend 4,00 € / Recommended 3,00 € Use");
  typePrice(w, "4.00");
  assert.equal(lines(w), "= 0,00 € / Trend 4,00 € / Recommended 3,00 € Use", "equal: no warning");
  assert.equal(fetch.calls.length, calls);
});

test("want edit page: 'Use' puts the recommended price in Buy Price, without submitting", async () => {
  const { w } = editPage();
  await w.CMC.runWantEdit();
  const use = w.document.querySelector(".cmc-use");
  assert.equal(use.type, "button", "inside Cardmarket's form: must not submit it");
  use.click();
  assert.equal(priceInput(w).value, "3.00");
  assert.equal(lines(w), "▼ 1,00 € / Trend 4,00 € / Recommended 3,00 € Use");
  // A comma in the field: the same format back.
  typePrice(w, "7,00");
  w.document.querySelector(".cmc-use").click();
  assert.equal(priceInput(w).value, "3,00");
});

test("want edit page: changing Expansion or Foil? looks the trend up again", async () => {
  const { w } = editPage({ settings: { trendSource: "printing" } });
  await w.CMC.runWantEdit();
  assert.ok(lines(w).includes("Trend 4,00 €"), "Any: cheapest EN");
  // Picked in Cardmarket's widget (seen by the MutationObserver).
  choose(w, [JOU], "widget");
  await until(() => lines(w).includes("Trend 5,00 €"));
  assert.deepEqual(notes(w), ["(Trend from: Journey into Nyx)"]);
  // Foil? Yes: the foil trend.
  const foil = w.document.getElementById("isFoil");
  foil.value = "Y";
  foil.dispatchEvent(new w.Event("change", { bubbles: true }));
  await until(() => lines(w).includes("Trend 9,00 €"));
  // Back to "Any": the fallback note again.
  choose(w, [], "both");
  await until(() => lines(w).includes("Trend 4,00 €"));
  assert.deepEqual(notes(w), ["(Trend from: Cheap Set)", "No printing selected, using lowest EN printing as trend"]);
});

test("want edit page: the % field in the box saves as you type and redraws, invalid values aren't saved", async () => {
  const { w, browser, fetch } = editPage();
  await w.CMC.runWantEdit();
  const calls = fetch.calls.length;
  const pct = w.document.querySelector(".cmc-overview .cmc-pct");
  assert.equal(pct.value, "25");
  const typePct = (v) => { pct.value = v; pct.dispatchEvent(new w.Event("input", { bubbles: true })); };
  typePct("50");
  await until(() => browser.storage.local.data.settings && browser.storage.local.data.settings.recommendPct === 50);
  await until(() => lines(w).includes("Recommended 2,00 €"));
  for (const bad of ["100", "-1", "2.5", ""]) {
    typePct(bad);
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(pct.classList.contains("cmc-invalid"), bad);
    assert.equal(browser.storage.local.data.settings.recommendPct, 50, bad);
  }
  typePct("0");
  await until(() => browser.storage.local.data.settings.recommendPct === 0);
  assert.ok(!pct.classList.contains("cmc-invalid"));
  assert.equal(fetch.calls.length, calls, "a new % needs no lookup");
  assert.equal(w.document.querySelector(".cmc-overview .cmc-pct"), pct, "the box (and the field's focus) stays");
});

test("want edit page: the trend source switch re-checks the page", async () => {
  const { w } = editPage({ chosen: [JOU] });
  await w.CMC.runWantEdit();
  assert.ok(lines(w).includes("Trend 4,00 €"));
  [...w.document.querySelectorAll(".cmc-source button")].find((b) => text(b) === "This printing").click();
  await until(() => lines(w).includes("Trend 5,00 €"));
});

test("want edit page: turned off -> no lookups and no notes, only the On button", async () => {
  const { w, fetch } = editPage({ settings: { enabled: false } });
  await w.CMC.runWantEdit();
  assert.equal(fetch.calls.length, 0);
  assert.equal(w.document.querySelectorAll(".cmc-want-edit").length, 0);
  assert.ok(w.document.querySelector(".cmc-off-box"));
});

test("want edit page: the wants list script leaves it alone (and the other way round)", async () => {
  const { w, fetch } = editPage();
  await w.CMC.runWantEdit();
  await w.CMC.runWants();
  assert.equal(w.document.querySelectorAll(".cmc-want-edit").length, 1, "notes not removed by wants.js");
  assert.equal(w.document.querySelectorAll(".cmc-overview").length, 1);
  const list = loadPage(fixture("real-wants.html"), WANTS_SCRIPTS, fetch, { browser: fakeBrowser(), url: "https://www.cardmarket.com/en/Magic/Wants/123" });
  await list.CMC.runWantEdit();
  assert.equal(list.document.querySelectorAll("[data-cmc]").length, 0);
});

test("want edit page: fields not found -> the box says so, no lookups", async () => {
  const fetch = scryfall();
  const w = loadPage("<body><h1>Edit Card - X</h1></body>", WANTS_SCRIPTS, fetch, { browser: fakeBrowser(), url: URL });
  await w.CMC.runWantEdit();
  assert.ok(text(w.document.querySelector(".cmc-overview")).includes("wasn't found"));
  assert.equal(fetch.calls.length, 0);
});

test("want edit page, cheapest EN: hovering '(Trend from: …, N cheaper filtered)' names the filtered sets", async () => {
  const memo = { set_name: "World Championship Decks 1997", set: "wc97", set_type: "memorabilia", prices: { eur: "1.5" } };
  const { w } = editPage({ fetch: scryfall({}, [memo, print(4, "Cheap Set")]) });
  await w.CMC.runWantEdit();
  const from = w.document.querySelector(".cmc-from");
  assert.equal(text(from), "(Trend from: Cheap Set, 1 cheaper filtered)");
  assert.equal(from.title.replace(/\s/g, " "), "Cheaper in filtered sets: World Championship Decks 1997: € 1,50");
});
