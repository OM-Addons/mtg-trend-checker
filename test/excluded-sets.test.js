// "Cheapest English printing" can skip printings by category (Scryfall set type or a few set
// codes) and by individual set (settings.excludedCategories / excludedSets), plus the daily
// cleanup of expired cache entries.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const { fixture, loadPage, fakeBrowser, fakeScryfall, print, printing, text, nameNotes, priceNotes, CART_SCRIPTS, OFFER_SCRIPTS } = require("./helpers");

const plain = (v) => JSON.parse(JSON.stringify(v));
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const searchCalls = (fetch) => fetch.calls.filter((c) => c.startsWith("/cards/search"));
const DAY = 24 * 60 * 60 * 1000;

/** A printing with a set type, as /cards/search returns it. */
const typed = (eur, set_name, set, set_type) => ({ set_name, set, set_type, prices: { eur: eur == null ? null : String(eur) } });

const cmc = () => loadPage("<body></body>", ["settings.js"], null).CMC;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

test("excluded sets: Memorabilia is skipped by default, also for settings saved before the feature", () => {
  const { migrate, DEFAULTS } = cmc();
  assert.deepEqual(plain(DEFAULTS.excludedCategories), ["memorabilia"]);
  assert.deepEqual(plain(DEFAULTS.excludedSets), []);
  const old = migrate({ brackets: [{ from: 1, pct: 25 }], englishOnly: true });
  assert.deepEqual(plain([old.excludedCategories, old.excludedSets]), [["memorabilia"], []]);
  assert.deepEqual(plain(migrate({ excludedCategories: [] }).excludedCategories), [], "unticking everything is kept");
});

test("excluded sets: unknown categories and odd set codes are dropped, codes are lowercased once each", () => {
  const { migrate } = cmc();
  const s = migrate({ excludedCategories: ["promo", "nonsense", "promo"], excludedSets: ["SLD", " m10 ", "sld", "", 5, "no spaces!", null] });
  assert.deepEqual(plain(s.excludedCategories), ["promo"]);
  assert.deepEqual(plain(s.excludedSets), ["sld", "m10"]);
  assert.deepEqual(plain(migrate({ excludedCategories: "promo", excludedSets: {} })), plain({ ...migrate({}), excludedCategories: [], excludedSets: [] }));
});

test("exclusionOf: categories become Scryfall set types and set codes, merged with the ticked sets", () => {
  const { exclusionOf } = cmc();
  assert.deepEqual(plain(exclusionOf({ excludedCategories: ["memorabilia", "secretLair"], excludedSets: ["m10", "sld"] })), {
    types: ["memorabilia"],
    sets: ["m10", "pssc", "sld", "slc", "slp", "slu"].sort(),
  });
  assert.deepEqual(plain(exclusionOf({ excludedCategories: [], excludedSets: [] })), { types: [], sets: [] });
});

// ---------------------------------------------------------------------------
// lookup()
// ---------------------------------------------------------------------------

function boltPage(opts = {}) {
  const fetch = fakeScryfall({
    byProductId: { 1: printing("bolt", 2, 6, "Magic 2010"), 2: "gold" },
    prints: {
      bolt: [
        typed(0.4, "World Championship Decks 1997", "wc97", "memorabilia"),
        typed(0.8, "Secret Lair Drop", "sld", "box"),
        typed(2, "Magic 2010", "m10", "core"),
        typed(5, "Promo", "pm10", "promo"), // skipped but pricier: not counted
      ],
      gold: [typed(3, "World Championship Decks 1997", "wc97", "memorabilia"), typed(1, "Collectors' Edition", "ced", "memorabilia")],
    },
  });
  return { w: loadPage("<body></body>", OFFER_SCRIPTS, fetch, opts), fetch };
}
const ex = (types, sets = []) => ({ types, sets });

test("lookup: skipped printings don't count for the cheapest, only cheaper filtered ones are counted", async () => {
  const { w } = boltPage();
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia", "promo"], ["sld"]) });
  assert.deepEqual([p.trend, p.set, p.skipped, !!p.excludedFallback], [2, "Magic 2010", 2, false]);
  assert.equal(w.CMC.trendSetText(p), "Magic 2010, 2 cheaper filtered");
});

test("lookup: the cheaper filtered sets are kept for the hover, each set once at its cheapest with a count, cheapest first", async () => {
  const fetch = fakeScryfall({
    byProductId: { 1: "bolt" },
    prints: {
      bolt: [
        typed(1.2, "Collectors' Edition", "ced", "memorabilia"),
        typed(0.9, "World Championship Decks 1997", "wc97", "memorabilia"),
        typed(0.45, "World Championship Decks 1997", "wc97", "memorabilia"),
        typed(2, "Magic 2010", "m10", "core"),
        typed(3, "International Collectors' Edition", "cei", "memorabilia"), // pricier: not listed
      ],
    },
  });
  const w = loadPage("<body></body>", OFFER_SCRIPTS, fetch);
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(p.skipped, 3, "the count stays per printing");
  assert.deepEqual(plain(p.filteredSets), [
    { set: "World Championship Decks 1997", trend: 0.45, count: 2 },
    { set: "Collectors' Edition", trend: 1.2, count: 1 },
  ]);
  assert.equal(p.filteredSets.reduce((n, f) => n + f.count, 0), p.skipped, "the counts add up to N");
  assert.equal(w.CMC.filteredSetsText(p).replace(/\s/g, " "),
    "Cheaper in filtered sets: World Championship Decks 1997 (2): € 0,45 Collectors' Edition: € 1,20");
  assert.equal(w.CMC.filteredSetsText(p).split("\n").length, 3, "one line per set");
});

test("filteredSetsText: nothing when nothing cheaper was filtered or every printing is skipped", () => {
  const { w } = boltPage();
  assert.equal(w.CMC.filteredSetsText({ skipped: 0, filteredSets: [] }), "");
  assert.equal(w.CMC.filteredSetsText({ skipped: 0, excludedFallback: true }), "");
  assert.equal(w.CMC.filteredSetsText({ skipped: 2 }), "", "old entry without the sets: no hover");
});

test("lookup: without anything skipped the result is as before (no skipped note)", async () => {
  const { w } = boltPage();
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex([]) });
  assert.deepEqual([p.trend, p.set, p.skipped], [0.4, "World Championship Decks 1997", 0]);
  assert.equal(w.CMC.trendSetText(p), "World Championship Decks 1997");
  const none = await w.CMC.lookup("1", "Lightning Bolt");
  assert.equal(none.trend, 0.4, "no exclude option: nothing skipped");
});

test("lookup: when every printing is skipped, the cheapest is used anyway and marked", async () => {
  const { w } = boltPage();
  const p = await w.CMC.lookup("2", "Gold card", { exclude: ex(["memorabilia"]) });
  assert.deepEqual([p.trend, p.set, p.excludedFallback], [1, "Collectors' Edition", true]);
  assert.equal(w.CMC.trendSetText({ ...p, foilOnly: true }), "Collectors' Edition, foil, excluded set");
});

test("lookup: 'This printing' ignores the skipped sets", async () => {
  const { w } = boltPage();
  const p = await w.CMC.lookup("1", "Lightning Bolt", { source: "printing", exclude: ex(["core"], ["m10"]) });
  assert.deepEqual([p.trend, p.set, p.skipped], [2, "Magic 2010", undefined]);
});

test("cache: same skipped sets (in any order) come from the cache, other ones fetch the card again", async () => {
  const browser = fakeBrowser();
  const { w, fetch } = boltPage({ browser });
  await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia", "promo"], ["sld", "abc"]) });
  await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["promo", "memorabilia"], ["abc", "sld"]) });
  assert.equal(searchCalls(fetch).length, 1);
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(searchCalls(fetch).length, 2, "selection changed: fetched again");
  assert.deepEqual([p.trend, p.set, p.skipped], [0.8, "Secret Lair Drop", 1]);
  assert.equal(browser.storage.local.data["cmc:oracle:bolt"].v.sig, "memorabilia|", "the entry remembers what was skipped");
});

test("cache: an entry with a cheaper-filtered count but no set names is fetched again once", async () => {
  const sig = "memorabilia|";
  const browser = fakeBrowser({
    "cmc:pid:1": { t: Date.now(), v: { oracleId: "bolt", name: "Lightning Bolt" } },
    "cmc:oracle:bolt": { t: Date.now(), v: { sig, v: { trend: 0.8, foilOnly: false, set: "Secret Lair Drop", setCode: "SLD", printings: 4, skipped: 1 } } },
  });
  const { w, fetch } = boltPage({ browser });
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(searchCalls(fetch).length, 1, "refetched");
  assert.deepEqual(plain(p.filteredSets), [{ set: "World Championship Decks 1997", trend: 0.4, count: 1 }]);
  await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(searchCalls(fetch).length, 1, "the new entry comes from the cache");
});

test("cache: an entry with set names but no per-set counts is fetched again once", async () => {
  const browser = fakeBrowser({
    "cmc:pid:1": { t: Date.now(), v: { oracleId: "bolt", name: "Lightning Bolt" } },
    "cmc:oracle:bolt": { t: Date.now(), v: { sig: "memorabilia|", v: { trend: 0.8, foilOnly: false, set: "Secret Lair Drop", setCode: "SLD", printings: 4, skipped: 1, filteredSets: [{ set: "World Championship Decks 1997", trend: 0.4 }] } } },
  });
  const { w, fetch } = boltPage({ browser });
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(searchCalls(fetch).length, 1, "refetched");
  assert.equal(p.filteredSets[0].count, 1);
});

test("cache: an entry without anything cheaper filtered is not fetched again", async () => {
  const browser = fakeBrowser({
    "cmc:pid:1": { t: Date.now(), v: { oracleId: "bolt", name: "Lightning Bolt" } },
    "cmc:oracle:bolt": { t: Date.now(), v: { sig: "|", v: { trend: 0.4, foilOnly: false, set: "World Championship Decks 1997", setCode: "WC97", printings: 4, skipped: 0 } } },
  });
  const { w, fetch } = boltPage({ browser });
  await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex([]) });
  assert.equal(searchCalls(fetch).length, 0);
});

test("cache: an entry from before this feature (no record of skipped sets) is fetched again", async () => {
  const browser = fakeBrowser({
    "cmc:pid:1": { t: Date.now(), v: { oracleId: "bolt", name: "Lightning Bolt" } },
    "cmc:oracle:bolt": { t: Date.now(), v: { trend: 0.4, foilOnly: false, set: "World Championship Decks 1997", setCode: "WC97", printings: 4 } },
  });
  const { w, fetch } = boltPage({ browser });
  const p = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(searchCalls(fetch).length, 1);
  assert.equal(p.set, "Secret Lair Drop");
});

// ---------------------------------------------------------------------------
// Notes on the pages
// ---------------------------------------------------------------------------

test("cart: the note says how many cheaper printings were skipped", async () => {
  const fetch = fakeScryfall({
    byProductId: { 100: "bolt", 200: "counter", 300: "solring" },
    prints: {
      bolt: [typed(0.5, "Promo", "p", "promo"), typed(1.8, "M10", "m10", "core")],
      counter: [typed(0.9, "Masters 25", "a25", "masters")],
      solring: [typed(2.1, "Commander", "cmd", "commander")],
    },
  });
  const browser = fakeBrowser({ settings: { excludedCategories: ["promo"] } });
  const w = loadPage(fixture("cart.html"), CART_SCRIPTS, fetch, { browser });
  await w.CMC.run();
  const notes = nameNotes(w);
  assert.equal(notes[0], "(Trend from: M10, 1 cheaper filtered)");
  assert.equal(notes[1], "(Trend from: Masters 25)", "nothing skipped: plain note");
  const hovers = [...w.document.querySelectorAll(".cmc-name-note")].map((n) => n.title.replace(/\s/g, " "));
  assert.equal(hovers[0], "Cheaper in filtered sets: Promo: € 0,50", "hover names the filtered set");
  assert.equal(hovers[1], "", "nothing filtered: no hover");
  assert.equal(priceNotes(w)[0], "▼ 1,00 € / Trend 1,80 €");
});

test("seller page: default settings skip Memorabilia, in the note and the name tooltip", async () => {
  const names = ["Low Deal", "Low NoDeal", "Mid Deal", "High Deal", "High NoDeal", "Boundary Five", "German Deal", "Above Trend", "Cheap Card"];
  const prints = Object.fromEntries(names.map((n) => [n, [print(10, "S")]]));
  prints["Mid Deal"] = [typed(1, "World Championship Decks 1997", "wc97", "memorabilia"), typed(4, "M10", "m10", "core")];
  prints["High Deal"] = [typed(10, "Collectors' Edition", "ced", "memorabilia")];
  const fetch = fakeScryfall({ byProductId: { 555: "High Deal" }, byName: Object.fromEntries(names.map((n) => [n, n])), prints });
  const browser = fakeBrowser({ settings: { englishOnly: true } });
  const w = loadPage(fixture("offers-list.html"), OFFER_SCRIPTS, fetch, { browser });
  await w.CMC.runOffers();
  const notes = nameNotes(w).join(" | ");
  assert.match(notes, /\(Trend from: M10, 1 cheaper filtered\)/);
  assert.match(notes, /\(Trend from: Collectors' Edition, excluded set\)/);
  assert.match(priceNotes(w).join(" | "), /0,60 € ▼ \(15%\) 🔥 \/ 4,00 € Trend/);
  const mid = [...w.document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Mid Deal");
  assert.match(mid.title, /cheapest EN trend: €\s4,00 \(M10, 1 cheaper filtered\)\nCheaper in filtered sets:\nWorld Championship Decks 1997: €\s1,00$/);
  const note = [...w.document.querySelectorAll(".cmc-name-note")].find((n) => text(n).includes("M10, 1 cheaper filtered"));
  assert.match(note.title, /^Cheaper in filtered sets:\nWorld Championship Decks 1997: €\s1,00$/);
});

test("seller page: skipping sets keeps 'no API calls under €1 and for other languages'", async () => {
  const names = ["Cheap Card", "German Deal"];
  const fetch = fakeScryfall({ byName: Object.fromEntries(names.map((n) => [n, n])), prints: {} });
  const browser = fakeBrowser({ settings: { englishOnly: true, excludedCategories: ["promo", "memorabilia"], excludedSets: ["m10"] } });
  const w = loadPage(fixture("offers-list.html"), OFFER_SCRIPTS, fetch, { browser });
  await w.CMC.runOffers();
  for (const n of names) assert.ok(!fetch.calls.some((c) => c.includes(n)), `${n}: no lookup`);
});

// ---------------------------------------------------------------------------
// Warning: the card itself is a printing from a skipped set
// ---------------------------------------------------------------------------

/** Lightning Bolt, offered as the gold-bordered WC97 printing (product 7) or as M10 (product 1). */
function goldPage(opts = {}) {
  const fetch = fakeScryfall({
    byProductId: {
      1: { ...printing("bolt", 2, 6, "Magic 2010"), set: "m10", set_type: "core" },
      7: { ...printing("bolt", 0.4, null, "World Championship Decks 1997"), set: "wc97", set_type: "memorabilia" },
    },
    prints: { bolt: [typed(0.4, "World Championship Decks 1997", "wc97", "memorabilia"), typed(2, "Magic 2010", "m10", "core")] },
  });
  return { w: loadPage("<body></body>", OFFER_SCRIPTS, fetch, opts), fetch };
}
const productCalls = (fetch, id) => fetch.calls.filter((c) => c === `/cards/cardmarket/${id}`).length;

test("filtered-set warning: a printing from a skipped category or set is flagged, still with the normal trend", async () => {
  const { w, fetch } = goldPage();
  const p = await w.CMC.lookup("7", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.deepEqual([p.trend, p.set, p.filteredSet], [2, "Magic 2010", "World Championship Decks 1997"]);
  assert.equal(productCalls(fetch, 7), 1, "the printing came with the card: no extra call");
  const bySet = await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex([], ["m10"]) });
  assert.equal(bySet.filteredSet, "Magic 2010", "a single skipped set counts too");
  assert.equal((await w.CMC.lookup("1", "Lightning Bolt", { exclude: ex(["memorabilia"]) })).filteredSet, undefined, "normal printing: no warning");
});

test("filtered-set warning: not in 'This printing' mode or with nothing skipped", async () => {
  const { w } = goldPage();
  assert.equal((await w.CMC.lookup("7", "Lightning Bolt", { source: "printing", exclude: ex(["memorabilia"]) })).filteredSet, undefined);
  assert.equal((await w.CMC.lookup("7", "Lightning Bolt", { exclude: ex([]) })).filteredSet, undefined);
  assert.equal((await w.CMC.lookup("7", "Lightning Bolt")).filteredSet, undefined);
});

test("filtered-set warning: without a product ID the printing is unknown, so no warning and no product call", async () => {
  const fetch = fakeScryfall({ byName: { "Lightning Bolt": "bolt" }, prints: { bolt: [typed(0.4, "World Championship Decks 1997", "wc97", "memorabilia"), typed(2, "Magic 2010", "m10", "core")] } });
  const w = loadPage("<body></body>", OFFER_SCRIPTS, fetch);
  const p = await w.CMC.lookup(null, "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.deepEqual([p.trend, p.filteredSet], [2, undefined]);
  assert.ok(!fetch.calls.some((c) => c.startsWith("/cards/cardmarket/")));
});

test("filtered-set warning: not when every printing is skipped (the note already says 'excluded set')", async () => {
  const { w } = goldPage();
  const p = await w.CMC.lookup("7", "Lightning Bolt", { exclude: ex(["memorabilia", "core"]) });
  assert.deepEqual([p.excludedFallback, p.filteredSet], [true, undefined]);
});

test("filtered-set warning: a printing cached without its set type is fetched once more", async () => {
  const browser = fakeBrowser({
    "cmc:pid:7": { t: Date.now(), v: { oracleId: "bolt", name: "Lightning Bolt" } },
    "cmc:print:7": { t: Date.now(), v: { name: "Lightning Bolt", set: "World Championship Decks 1997", setCode: "WC97", eur: 0.4, eurFoil: null, nonfoil: true } },
  });
  const { w, fetch } = goldPage({ browser });
  const p = await w.CMC.lookup("7", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(p.filteredSet, "World Championship Decks 1997");
  await w.CMC.lookup("7", "Lightning Bolt", { exclude: ex(["memorabilia"]) });
  assert.equal(productCalls(fetch, 7), 1, "fetched once, then cached with its set type");
});

test("seller page: an offer from a filtered set gets a warning line, a tooltip and a count, and is still a deal", async () => {
  const names = ["Low Deal", "Low NoDeal", "Mid Deal", "High Deal", "High NoDeal", "Boundary Five", "German Deal", "Above Trend", "Cheap Card"];
  const prints = Object.fromEntries(names.map((n) => [n, [print(10, "S")]]));
  prints["High Deal"] = [typed(0.5, "World Championship Decks 1997", "wc97", "memorabilia"), typed(12, "M10", "m10", "core")];
  const fetch = fakeScryfall({
    byProductId: { 555: { oracle_id: "High Deal", set_name: "World Championship Decks 1997", set: "wc97", set_type: "memorabilia", prices: { eur: "0.5" } } },
    byName: Object.fromEntries(names.map((n) => [n, n])), prints,
  });
  const browser = fakeBrowser({ settings: { englishOnly: true } });
  const w = loadPage(fixture("offers-list.html"), OFFER_SCRIPTS, fetch, { browser });
  await w.CMC.runOffers();
  const warnings = [...w.document.querySelectorAll(".cmc-filtered-note")].map(text);
  assert.deepEqual(warnings, ["⚠️ World Championship Decks 1997 (filtered set)"]);
  const high = [...w.document.querySelectorAll("a")].find((a) => a.textContent.trim() === "High Deal");
  assert.match(high.title, /· ⚠️ World Championship Decks 1997 \(filtered set\)\nCheaper in filtered sets:\nWorld Championship Decks 1997: €\s0,50$/);
  assert.ok(high.closest(".article-row").classList.contains("cmc-deal-row"), "warn only: 9,00 vs 12,00 is still a deal");
  const box = text(w.document.querySelector(".cmc-overview"));
  assert.match(box, /⚠️ 1 from filtered sets/);
  assert.match(box, /High Deal: € 9,00 vs € 12,00/);
});

test("seller page: no filtered-set line in the overview when there are none", async () => {
  const fetch = fakeScryfall({ byName: { "Low Deal": "Low Deal" }, prints: { "Low Deal": [print(10, "S")] } });
  const w = loadPage(fixture("offers-list.html"), OFFER_SCRIPTS, fetch, { browser: fakeBrowser() });
  await w.CMC.runOffers();
  assert.doesNotMatch(text(w.document.querySelector(".cmc-overview")), /filtered sets/);
  assert.equal(w.document.querySelectorAll(".cmc-filtered-note").length, 0);
});

test("cart: a card from a filtered set gets the warning below the name and counts in the overview; the comparison is unchanged", async () => {
  const fetch = fakeScryfall({
    byProductId: { 100: { oracle_id: "bolt", set_name: "Collectors' Edition", set: "ced", set_type: "memorabilia" }, 200: "counter", 300: "solring" },
    prints: {
      bolt: [typed(0.5, "Collectors' Edition", "ced", "memorabilia"), typed(1.8, "M10", "m10", "core")],
      counter: [typed(0.9, "Masters 25", "a25", "masters")],
      solring: [typed(2.1, "Commander", "cmd", "commander")],
    },
  });
  const w = loadPage(fixture("cart.html"), CART_SCRIPTS, fetch, { browser: fakeBrowser() });
  await w.CMC.run();
  const bolt = w.document.querySelector("tr[data-product-id='100'] td.name");
  assert.deepEqual([...bolt.querySelectorAll(".cmc-name-note")].map(text), ["(Trend from: M10, 1 cheaper filtered)", "⚠️ Collectors' Edition (filtered set)"]);
  assert.equal(priceNotes(w)[0], "▼ 1,00 € / Trend 1,80 €", "still compared with the normal trend");
  assert.match(text(w.document.querySelector(".cmc-overview")), /⚠️ 1 from filtered sets/);
  w.CMC.removeMarks();
  assert.equal(w.document.querySelectorAll(".cmc-filtered-note").length, 0, "removed on a re-run");
});

// ---------------------------------------------------------------------------
// Cleanup of expired cache entries
// ---------------------------------------------------------------------------

test("cleanup: expired cache entries are removed, fresh ones and the settings are kept", async () => {
  const now = Date.now();
  const browser = fakeBrowser({
    settings: { englishOnly: true },
    "cmc:pid:1": { t: now - DAY - 1, v: { oracleId: "old" } },
    "cmc:oracle:old": { t: now - 3 * DAY, v: null },
    "cmc:pid:2": { t: now - 1000, v: { oracleId: "fresh" } },
    "cmc:broken": "not an entry",
  });
  const w = loadPage("<body></body>", OFFER_SCRIPTS, null, { browser });
  assert.equal(await w.CMC.cleanupCache(now), 3);
  assert.deepEqual(Object.keys(browser.storage.local.data).sort(), ["cacheCleanedAt", "cmc:pid:2", "settings"]);
});

test("cleanup: runs at most once a day", async () => {
  const now = Date.now();
  const browser = fakeBrowser({ cacheCleanedAt: now - 1000, "cmc:pid:1": { t: now - 2 * DAY, v: null } });
  const w = loadPage("<body></body>", OFFER_SCRIPTS, null, { browser });
  assert.equal(await w.CMC.cleanupCache(now), 0, "cleaned a moment ago");
  assert.ok("cmc:pid:1" in browser.storage.local.data);
  assert.equal(await w.CMC.cleanupCache(now + DAY), 1, "a day later it runs again");
});

test("cleanup: runs once before the first lookup of a page", async () => {
  const browser = fakeBrowser({ "cmc:pid:9": { t: Date.now() - 2 * DAY, v: null } });
  const { w } = boltPage({ browser });
  await w.CMC.lookup("1", "Lightning Bolt");
  assert.ok(!("cmc:pid:9" in browser.storage.local.data), "expired entry removed");
  assert.equal(typeof browser.storage.local.data.cacheCleanedAt, "number");
  assert.ok("cmc:oracle:bolt" in browser.storage.local.data, "the fresh lookup is cached");
});

test("Refresh prices keeps the cleanup date (it only clears cmc: keys)", async () => {
  const browser = fakeBrowser({ cacheCleanedAt: 123, "cmc:pid:1": { t: Date.now(), v: null } });
  const w = loadPage("<body></body>", OFFER_SCRIPTS, null, { browser });
  await w.CMC.clearCache();
  assert.deepEqual(Object.keys(browser.storage.local.data), ["cacheCleanedAt"]);
});

// ---------------------------------------------------------------------------
// Settings page
// ---------------------------------------------------------------------------

const OPTIONS = path.join(__dirname, "..", "extension", "options");
const SETS = [
  { code: "fdn", name: "Foundations", set_type: "core", digital: false },
  { code: "m10", name: "Magic 2010", set_type: "core", digital: false },
  { code: "mh2", name: "Modern Horizons 2", set_type: "draft_innovation", digital: false },
  { code: "mh1", name: "Modern Horizons", set_type: "draft_innovation", digital: false },
  { code: "ymid", name: "Alchemy: Innistrad", set_type: "alchemy", digital: true },
  { code: "tmh2", name: "Modern Horizons 2 Tokens", set_type: "token", digital: false },
];

/** options.html with a fake storage and a fake Scryfall /sets (or a failing one). */
async function optionsPage(stored, { fail = false } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(OPTIONS, "options.html"), "utf8"), { runScripts: "outside-only" });
  const w = dom.window;
  w.browser = fakeBrowser(stored ? { settings: stored } : {});
  const calls = [];
  w.fetch = async (url) => {
    calls.push(url);
    if (fail) throw new Error("offline");
    return { ok: true, status: 200, json: async () => ({ data: SETS }) };
  };
  w.eval(fs.readFileSync(path.join(__dirname, "..", "extension", "src", "settings.js"), "utf8"));
  w.eval(fs.readFileSync(path.join(OPTIONS, "options.js"), "utf8"));
  await wait();
  const d = w.document;
  const search = async (q) => {
    const input = d.getElementById("setSearch");
    input.value = q;
    input.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  const listed = () => [...d.querySelectorAll("#setList label")].map(text);
  const chips = () => [...d.querySelectorAll("#chips button")].map(text);
  const click = async (id) => { d.getElementById(id).click(); await wait(); };
  w.confirm = () => true; // "Reset to defaults?" (jsdom has no dialogs)
  return { w, d, calls, search, listed, chips, click, stored: () => w.browser.storage.local.data.settings };
}

test("settings page: categories are listed, Memorabilia ticked by default", async () => {
  const { d } = await optionsPage();
  const boxes = [...d.querySelectorAll("#categories input")];
  assert.deepEqual(boxes.map((b) => b.dataset.category), ["memorabilia", "funny", "promo", "secretLair", "theList"]);
  assert.deepEqual(boxes.filter((b) => b.checked).map((b) => b.dataset.category), ["memorabilia"]);
  assert.match(text(d.body), /Only used with "Cheapest English printing"/);
});

test("settings page: search lists matching paper sets (name or code), not digital or token sets", async () => {
  const { search, listed, d } = await optionsPage();
  assert.match(text(d.getElementById("setStatus")), /Type to search 4 sets/);
  assert.deepEqual(listed(), [], "nothing listed before typing");
  await search("modern");
  assert.deepEqual(listed(), ["Modern Horizons 2 (MH2)", "Modern Horizons (MH1)"]);
  await search("M1");
  assert.deepEqual(listed(), ["Magic 2010 (M10)"]);
  await search("zzz");
  assert.match(text(d.getElementById("setStatus")), /No set matches/);
});

test("settings page: ticking a set adds a tag, saving stores it, the tag removes it again", async () => {
  const { d, search, chips, click, stored } = await optionsPage();
  await search("modern");
  d.querySelector("#setList input[data-set=mh2]").click();
  assert.deepEqual(chips(), ["Modern Horizons 2 (MH2) ✕"]);
  d.querySelector("#categories input[data-category=promo]").click();
  await wait();
  assert.deepEqual(plain([stored().excludedCategories, stored().excludedSets]), [["memorabilia", "promo"], ["mh2"]]);
  assert.match(text(d.getElementById("saved")), /Prices will be fetched again/);

  d.querySelector("#chips button").click();
  assert.deepEqual(chips(), []);
  assert.equal(d.querySelector("#setList input[data-set=mh2]").checked, false, "the list follows the tag");
  await wait();
  assert.deepEqual(plain(stored().excludedSets), []);
});

test("settings page: changing something other than the skipped sets doesn't announce a refetch", async () => {
  const { d, click } = await optionsPage({ excludedSets: ["m10"] });
  await click("englishOnly");
  assert.equal(text(d.getElementById("saved")), "Saved ✓");
});

test("settings page: the set list is fetched once and cached for a day", async () => {
  const first = await optionsPage();
  assert.deepEqual(first.calls, ["https://api.scryfall.com/sets"]);
  const cached = first.w.browser.storage.local.data["cmc:sets"];
  assert.equal(cached.v.length, 4);

  // A fresh page with the cached list makes no request.
  const again = new JSDOM(fs.readFileSync(path.join(OPTIONS, "options.html"), "utf8"), { runScripts: "outside-only" });
  again.window.browser = fakeBrowser({ "cmc:sets": cached });
  const calls = [];
  again.window.fetch = async (u) => { calls.push(u); throw new Error("should not fetch"); };
  again.window.eval(fs.readFileSync(path.join(__dirname, "..", "extension", "src", "settings.js"), "utf8"));
  again.window.eval(fs.readFileSync(path.join(OPTIONS, "options.js"), "utf8"));
  await wait();
  assert.deepEqual(calls, []);
  assert.match(text(again.window.document.getElementById("setStatus")), /Type to search 4 sets/);
});

test("settings page: set list unavailable -> message, already skipped sets are kept on save", async () => {
  const { d, chips, click, stored } = await optionsPage({ excludedSets: ["sld"] }, { fail: true });
  assert.match(text(d.getElementById("setStatus")), /Couldn't load the set list/);
  assert.deepEqual(chips(), ["SLD ✕"]);
  await click("englishOnly");
  assert.deepEqual(plain(stored().excludedSets), ["sld"]);
});

test("settings page: reset ticks only Memorabilia and clears the sets", async () => {
  const { d, chips, click, stored } = await optionsPage({ excludedCategories: ["promo"], excludedSets: ["m10"] });
  assert.deepEqual(chips(), ["Magic 2010 (M10) ✕"]);
  await click("reset");
  assert.deepEqual(chips(), []);
  assert.deepEqual([...d.querySelectorAll("#categories input:checked")].map((b) => b.dataset.category), ["memorabilia"]);
  assert.deepEqual(plain([stored().excludedCategories, stored().excludedSets]), [["memorabilia"], []]);
});
