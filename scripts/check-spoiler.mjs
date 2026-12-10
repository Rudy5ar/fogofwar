// Usage: node scripts/check-spoiler.mjs
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch {
      if (specifier.startsWith(".") && context.parentURL) {
        const base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
        if (existsSync(base + ".ts")) return nextResolve(pathToFileURL(base + ".ts").href, context);
      }
      throw new Error(`Cannot resolve ${specifier}`);
    }
  },
});

const {
  buildBracket,
  buildDay,
  buildStandings,
  dayKey,
  isAfterMidnight,
  isTableBlock,
  isValidDay,
  isValidTimeZone,
  stageOf,
  tournamentDays,
} = await import("../lib/spoiler.ts");
const { demoMatches } = await import("../lib/demo.ts");

// 1. DST transition boundaries (Europe/Belgrade spring forward & fall back)
assert.equal(dayKey("2026-03-29T04:30:00Z", "Europe/Belgrade"), "2026-03-29");
assert.equal(isAfterMidnight("2026-03-29T04:30:00Z", "Europe/Belgrade"), false);
assert.equal(dayKey("2026-10-25T04:30:00Z", "Europe/Belgrade"), "2026-10-24");
assert.equal(isAfterMidnight("2026-10-25T04:30:00Z", "Europe/Belgrade"), true);

// 2. Validators reject malformed persisted values
assert.equal(isValidTimeZone("Europe/Belgrade"), true);
assert.equal(isValidTimeZone("Invalid/Zone"), false);
assert.equal(isValidTimeZone(""), false);
assert.equal(isValidDay("2026-10-25"), true);
assert.equal(isValidDay("2026-02-31"), false);
assert.equal(isValidDay("0000"), false);
assert.equal(isValidDay("not-a-date"), false);

// 3. Swiss multi-day draw must not leak round R+1 while round R still has unplayed matches
const tz = "Europe/Belgrade";
const done = demoMatches("demo-done", tz);
const swissRound = new Map();
const swissGames = new Map();
for (const m of done) {
  if (stageOf(m.block) !== "swiss") continue;
  const r = Math.max(swissGames.get(m.teams[0].code) ?? 0, swissGames.get(m.teams[1].code) ?? 0);
  swissRound.set(m.id, r);
  swissGames.set(m.teams[0].code, r + 1);
  swissGames.set(m.teams[1].code, r + 1);
}
for (const d of tournamentDays(done, tz)) {
  const todays = done.filter((m) => dayKey(m.start, tz) === d);
  const view = buildDay(done, d, new Set(todays.map((m) => m.id)), tz);
  const pendingSwiss = done.filter((m) => dayKey(m.start, tz) > d && stageOf(m.block) === "swiss");
  const minPendingRound = Math.min(...pendingSwiss.map((m) => swissRound.get(m.id)));
  for (const id of view.draw) {
    if (swissRound.has(id)) {
      assert.equal(
        swissRound.get(id),
        minPendingRound,
        `Day ${d} leaked Swiss round ${swissRound.get(id)} while round ${minPendingRound} is still pending`,
      );
    }
  }
}

// 4. Regional Qualifier is a bracket stage, not a standings table
assert.equal(isTableBlock("Regional Qualifier"), false);
assert.equal(stageOf("Regional Qualifier"), "qualifier");

// 5. Partial 3-match Round 1 playoff must not mislabel match 3 as "Final"
const partialPlayoffs = [
  { id: "p1", start: "2026-10-20T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "T1", name: "T1", image: "" }, { code: "G2", name: "G2", image: "" }], result: { wins: [3, 1], winner: 0 }, liveWins: null },
  { id: "p2", start: "2026-10-20T18:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "GEN", name: "Gen.G", image: "" }, { code: "BLG", name: "BLG", image: "" }], result: { wins: [3, 0], winner: 0 }, liveWins: null },
  { id: "p3", start: "2026-10-21T14:00:00Z", state: "unstarted", block: "Playoffs", bestOf: 5, teams: [{ code: "HLE", name: "HLE", image: "" }, { code: "TES", name: "TES", image: "" }], result: null, liveWins: null },
];
const bPartial = buildBracket(partialPlayoffs, buildDay(partialPlayoffs, "2026-10-21", new Set(), "UTC"), "2026-10-21", "UTC");
assert.equal(bPartial.columns.length, 1);
assert.equal(bPartial.columns[0].title, "Round 1");

// 6. Irregular 8-match double-elim bracket never places the same team twice in one column
const irreg = [
  { id: "m1", start: "2026-09-01T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "G2", name: "G2", image: "" }, { code: "VIT", name: "VIT", image: "" }], result: { wins: [3, 0], winner: 0 }, liveWins: null },
  { id: "m2", start: "2026-09-02T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "KC", name: "KC", image: "" }, { code: "GX", name: "GX", image: "" }], result: { wins: [3, 1], winner: 0 }, liveWins: null },
  { id: "m3", start: "2026-09-05T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "KC", name: "KC", image: "" }, { code: "G2", name: "G2", image: "" }], result: { wins: [1, 3], winner: 1 }, liveWins: null },
  { id: "m4", start: "2026-09-06T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "GX", name: "GX", image: "" }, { code: "NAVI", name: "NAVI", image: "" }], result: { wins: [2, 3], winner: 1 }, liveWins: null },
  { id: "m5", start: "2026-09-07T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "VIT", name: "VIT", image: "" }, { code: "MKOI", name: "MKOI", image: "" }], result: { wins: [2, 3], winner: 1 }, liveWins: null },
  { id: "m6", start: "2026-09-12T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "MKOI", name: "MKOI", image: "" }, { code: "NAVI", name: "NAVI", image: "" }], result: { wins: [3, 1], winner: 0 }, liveWins: null },
  { id: "m7", start: "2026-09-13T14:00:00Z", state: "completed", block: "Playoffs", bestOf: 5, teams: [{ code: "KC", name: "KC", image: "" }, { code: "MKOI", name: "MKOI", image: "" }], result: { wins: [0, 3], winner: 1 }, liveWins: null },
  { id: "m8", start: "2026-09-20T14:00:00Z", state: "completed", block: "Finals", bestOf: 5, teams: [{ code: "G2", name: "G2", image: "" }, { code: "MKOI", name: "MKOI", image: "" }], result: { wins: [3, 1], winner: 0 }, liveWins: null },
];
const bIrreg = buildBracket(irreg, buildDay(irreg, "2026-09-20", new Set(irreg.map((m) => m.id)), "UTC"), "2026-09-20", "UTC");
assert.equal(bIrreg.columns.at(-1)?.title, "Final");
for (const col of bIrreg.columns) {
  const codes = col.boxes.flatMap((b) => (b.kind === "pool" ? b.slots.flatMap((s) => s.teams.filter(Boolean).map((t) => t.code)) : []));
  assert.equal(new Set(codes).size, codes.length, `Duplicate team in column ${col.title}: ${codes.join(",")}`);
}

// 7. Mixed Groups + Swiss tournament must not count Groups wins toward Swiss qualification
const mixed = [
  { id: "g1", start: "2026-10-01T14:00:00Z", state: "completed", block: "Groups", bestOf: 1, teams: [{ code: "A", name: "A", image: "" }, { code: "B", name: "B", image: "" }], result: { wins: [1, 0], winner: 0 }, liveWins: null },
  { id: "g2", start: "2026-10-01T15:00:00Z", state: "completed", block: "Groups", bestOf: 1, teams: [{ code: "A", name: "A", image: "" }, { code: "C", name: "C", image: "" }], result: { wins: [1, 0], winner: 0 }, liveWins: null },
  { id: "s1", start: "2026-10-02T14:00:00Z", state: "completed", block: "Swiss", bestOf: 1, teams: [{ code: "A", name: "A", image: "" }, { code: "D", name: "D", image: "" }], result: { wins: [1, 0], winner: 0 }, liveWins: null },
];
const stMix = buildStandings(mixed, buildDay(mixed, "2026-10-03", new Set(), "UTC"), "2026-10-03", "UTC");
assert.deepEqual(
  { wins: stMix[0].wins, status: stMix[0].status },
  { wins: 1, status: null },
);

console.log("All spoiler, bracket, and DST checks passed.");
