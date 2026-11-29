// Wants list (real-wants.html: 7 wants). Two with a chosen expansion (Athreos, Journey into
// Nyx; Lotho, LTR), five with Expansion "Any"; Godless Shrine is Foil: Yes; Godless Shrine and
// Warren Soultrader have no max price.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture, loadPage, fakeBrowser, fakeScryfall, print, printing, text, WANTS_SCRIPTS } = require("./helpers");

const URL = "https://www.cardmarket.com/en/Magic/Wants/123";
const plain = (v) => JSON.parse(JSON.stringify(v));

const IDS = {
  athreos: "266627", birds: "919057", bleachbone: "807217", godless: "13181",
  lotho: "717061", malakir: "496410", warren: "771511",
};

/**
 * Fake Scryfall: every product id is a printing of its own card ("o<id>") with trend 5 (foil 9),
 * and the cheapest English printing of every card is 4 in "Cheap Set".
 * @param {object} [over] byProductId overrides
 */
function scryfall(over = {}, prints = {}) {
  const byProductId = {};
  const allPrints = {};
  for (const id of Object.values(IDS)) {
    byProductId[id] = printing(`o${id}`, 5, 9, `Set ${id}`);
    allPrints[`o${id}`] = [print(4, "Cheap Set"), print(5, `Set ${id}`)];
  }
  return fakeScryfall({ byProductId: { ...byProductId, ...over }, prints: { ...allPrints, ...prints } });
}

function wantsPage(settings = {}, fetch = scryfall(), url = URL) {
  const browser = fakeBrowser({ settings });
  return { w: loadPage(fixture("real-wants.html"), WANTS_SCRIPTS, fetch, { browser, url }), fetch, browser };
}

const rowOf = (w, name) => [...w.document.querySelectorAll("table tbody tr")].find((r) => text(r.querySelector("td.name")).startsWith(name));
const priceOf = (w, name) => [...rowOf(w, name).querySelectorAll(".cmc-price-note")].map((n) => [...n.children].map(text).join(" / ") || text(n)).join("");
const noteOf = (w, name) => [...rowOf(w, name).querySelectorAll("td.name .cmc-note")].map(text).join(" | ");

test("wants list: every want is read once, with printing, foil, max price and product id", () => {
  const w = loadPage(fixture("real-wants.html"), WANTS_SCRIPTS, null);
  const wants = w.CMC.parseWants(w.document).map(({ el, nameCell, priceCell, ...x }) => x);
  assert.deepEqual(plain(wants), [
    { name: "Athreos, God of Passage", productId: IDS.athreos, specific: true, unitPrice: 7, qty: 1, foil: false },
    { name: "Birds of Paradise", productId: IDS.birds, specific: false, unitPrice: 6, qty: 1, foil: false },
    { name: "Bleachbone Verge", productId: IDS.bleachbone, specific: false, unitPrice: 6, qty: 1, foil: false },
    { name: "Godless Shrine", productId: IDS.godless, specific: false, unitPrice: null, qty: 1, foil: true },
    { name: "Lotho, Corrupt Shirriff", productId: IDS.lotho, specific: true, unitPrice: 7, qty: 1, foil: false },
    { name: "Malakir Rebirth // Malakir Mire", productId: IDS.malakir, specific: false, unitPrice: 7, qty: 1, foil: false },
    { name: "Warren Soultrader", productId: IDS.warren, specific: false, unitPrice: null, qty: 1, foil: false },
  ]);
});

test("wants list: only the page of one list (not the lists overview or a want's edit page)", () => {
  const { isWantsListPage } = loadPage("<body></body>", WANTS_SCRIPTS, null).CMC;
  assert.equal(isWantsListPage("/en/Magic/Wants/24740606"), true);
  assert.equal(isWantsListPage("/de/Magic/Wants/24740606/"), true);
  assert.equal(isWantsListPage("/en/Magic/Wants"), false);
  assert.equal(isWantsListPage("/en/Magic/Wants/24740606/6a590f6cb582885a07043690"), false);
  assert.equal(isWantsListPage("/en/Magic/Wants/ShoppingWizard"), false);
});

test("wants list: elsewhere under /Wants/ nothing is added and nothing looked up", async () => {
  const { w, fetch } = wantsPage({}, scryfall(), "https://www.cardmarket.com/en/Magic/Wants");
  await w.CMC.runWants();
  assert.equal(fetch.calls.length, 0);
  assert.equal(w.document.querySelectorAll("[data-cmc]").length, 0);
});

test("wants list, cheapest EN: every want gets the cheapest trend, compared with the max price", async () => {
  const { w } = wantsPage();
  await w.CMC.runWants();
  // Max price 7 vs trend 4: ▲ 3 over. Same layout as the cart: label first.
  assert.equal(priceOf(w, "Athreos"), "⚠️ ▲ 3,00 € / Trend 4,00 €");
  assert.equal(priceOf(w, "Birds"), "⚠️ ▲ 2,00 € / Trend 4,00 €");
  // No max price: only the trend.
  assert.equal(priceOf(w, "Godless"), "Trend 4,00 €");
  assert.equal(priceOf(w, "Warren"), "Trend 4,00 €");
  assert.equal(noteOf(w, "Athreos"), "(Trend from: Cheap Set)");
  assert.equal(w.document.querySelectorAll(".cmc-price-note").length, 7);
  assert.equal(text(w.document.querySelector(".cmc-overview")).includes("Priced 7 of 7 wants"), true);
});

test("wants list: a max price under the trend is ▼ but not green (a low max price is no bargain)", async () => {
  const prints = { [`o${IDS.athreos}`]: [print(10, "Pricey")] };
  const { w } = wantsPage({}, scryfall({}, prints));
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Athreos"), "▼ 3,00 € / Trend 10,00 €");
  assert.equal(rowOf(w, "Athreos").querySelectorAll(".cmc-under").length, 0);
});

test("wants list, this printing: chosen expansions get their printing's trend, 'Any' gets none and no API call", async () => {
  const { w, fetch } = wantsPage({ trendSource: "printing" });
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Athreos"), "⚠️ ▲ 2,00 € / Trend 5,00 €");
  assert.equal(priceOf(w, "Lotho"), "⚠️ ▲ 2,00 € / Trend 5,00 €");
  assert.equal(noteOf(w, "Lotho"), `(Trend from: Set ${IDS.lotho})`);
  for (const name of ["Birds", "Bleachbone", "Godless", "Malakir", "Warren"]) {
    assert.equal(priceOf(w, name), "no trend", name);
    assert.equal(noteOf(w, name), "No trend: no printing chosen (Expansion: Any)", name);
  }
  assert.deepEqual(fetch.calls.sort(), [`/cards/cardmarket/${IDS.athreos}`, `/cards/cardmarket/${IDS.lotho}`].sort());
  const box = text(w.document.querySelector(".cmc-overview"));
  assert.ok(box.includes("Priced 2 of 7 wants"), box);
  assert.ok(box.includes("Birds of Paradise: no printing chosen"), box);
});

test("wants list, this printing: Foil: Yes uses the foil trend, without fallback", async () => {
  // Athreos (a chosen printing) set to Foil: Yes, like Cardmarket marks it; first without a foil trend.
  const fetch = scryfall({ [IDS.athreos]: printing(`o${IDS.athreos}`, 5, null, "JOU") });
  const { w } = wantsPage({ trendSource: "printing" }, fetch);
  const athreos = rowOf(w, "Athreos");
  athreos.querySelector("td.ternary-header").innerHTML = '<span class="visually-hidden">Y</span><span name="yes" aria-label="Yes"></span>';
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Athreos"), "no trend");
  assert.equal(noteOf(w, "Athreos"), "No foil trend for this printing");
  assert.ok(text(w.document.querySelector(".cmc-overview")).includes("Athreos, God of Passage: no foil trend for this printing"));

  const fetch2 = scryfall();
  const p2 = wantsPage({ trendSource: "printing" }, fetch2);
  rowOf(p2.w, "Athreos").querySelector("td.ternary-header").innerHTML = '<span name="yes"></span>';
  await p2.w.CMC.runWants();
  assert.equal(priceOf(p2.w, "Athreos"), "▼ 2,00 € / Trend 9,00 €");
});

test("wants list: filtered-set warning only for a chosen printing, not for 'Any' wants", async () => {
  // Both Athreos (chosen) and Birds (Any) have a thumbnail printing in a skipped (memorabilia) set.
  const memo = (oracle) => ({ ...printing(oracle, 5, 9, "World Champs"), set: "wc97", set_type: "memorabilia" });
  const fetch = scryfall({ [IDS.athreos]: memo(`o${IDS.athreos}`), [IDS.birds]: memo(`o${IDS.birds}`) });
  const { w } = wantsPage({}, fetch);
  await w.CMC.runWants();
  assert.equal(noteOf(w, "Athreos"), "(Trend from: Cheap Set) | ⚠️ World Champs (filtered set)");
  assert.equal(noteOf(w, "Birds"), "(Trend from: Cheap Set)");
  assert.ok(text(w.document.querySelector(".cmc-overview")).includes("⚠️ 1 from filtered sets"));
});

test("wants list: ⚠️ left of the difference only when the max price is strictly above the trend", async () => {
  const prints = { [`o${IDS.athreos}`]: [print(7, "Same")], [`o${IDS.birds}`]: [print(6.01, "Higher")], [`o${IDS.lotho}`]: [print(6.99, "Lower")] };
  const { w } = wantsPage({}, scryfall({}, prints));
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Athreos"), "= 0,00 € / Trend 7,00 €", "equal: no warning");
  assert.equal(priceOf(w, "Birds"), "▼ 0,01 € / Trend 6,01 €", "under: no warning");
  assert.equal(priceOf(w, "Lotho"), "⚠️ ▲ 0,01 € / Trend 6,99 €", "1 cent over: warning");
  assert.equal(priceOf(w, "Godless"), "Trend 4,00 €", "no max price: no warning");
  assert.equal(w.document.querySelectorAll(".cmc-over-warn").length, 3, "Lotho, Bleachbone, Malakir");
});

test("wants list: every want is looked up, also with a max price under €1 or no max price", async () => {
  const { w, fetch } = wantsPage();
  rowOf(w, "Birds").querySelector("td.buyPrice").innerHTML = "<span>0,50 €</span>";
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Birds"), "▼ 3,50 € / Trend 4,00 €");
  assert.ok(fetch.calls.includes(`/cards/cardmarket/${IDS.birds}`));
  assert.ok(fetch.calls.includes(`/cards/cardmarket/${IDS.warren}`));
});

test("wants list: turned off -> no parsing, no lookups, only the On button", async () => {
  const { w, fetch } = wantsPage({ enabled: false });
  await w.CMC.runWants();
  assert.equal(fetch.calls.length, 0);
  assert.equal(w.document.querySelectorAll(".cmc-note").length, 0);
  assert.ok(w.document.querySelector(".cmc-off-box"));
});

test("wants list: the trend source switch is the shared setting and re-checks the page", async () => {
  const { w, browser } = wantsPage();
  await w.CMC.runWants();
  const btn = [...w.document.querySelectorAll(".cmc-source button")].find((b) => text(b) === "This printing");
  btn.click();
  for (let i = 0; i < 50 && !(browser.storage.local.data.settings && browser.storage.local.data.settings.trendSource === "printing"); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(browser.storage.local.data.settings.trendSource, "printing");
  for (let i = 0; i < 100 && priceOf(w, "Birds") !== "no trend"; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(priceOf(w, "Birds"), "no trend");
});

test("wants list: unknown card -> no trend, listed as couldn't be priced", async () => {
  const fetch = fakeScryfall({ byProductId: {}, prints: {} });
  const { w } = wantsPage({}, fetch);
  await w.CMC.runWants();
  assert.equal(priceOf(w, "Athreos"), "no trend");
  assert.equal(noteOf(w, "Athreos"), "No English trend price found");
  const box = text(w.document.querySelector(".cmc-overview"));
  assert.ok(box.includes("Priced 0 of 7 wants"));
  assert.ok(box.includes("Couldn't be priced (7)"));
});

test("wants list: no wants table -> the box says so", async () => {
  const w = loadPage("<body><table><tbody><tr><td>x</td></tr></tbody></table></body>", WANTS_SCRIPTS, scryfall(), { browser: fakeBrowser(), url: URL });
  await w.CMC.runWants();
  assert.ok(text(w.document.querySelector(".cmc-overview")).includes("No wants recognised"));
});

