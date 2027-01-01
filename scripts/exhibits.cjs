// Offline exhibits for Part A and Part D: node scripts/exhibits.cjs
const fs = require("node:fs");
const L = require("../dist/logic");
const D = require("../dist/dive");
const { verify } = require("../checker/verify.cjs");
const { generate, random } = require("./generate.cjs");
const load = (n) => L.parseAtlas(fs.readFileSync(`data/${n}.json`, "utf8"));
const save = (n, v) =>
  fs.writeFileSync(`evidence/${n}.json`, JSON.stringify(v, null, 2) + "\n");
const first = load("first"),
  lantern = load("lantern"),
  tidal = load("tidal");
const f = (iris, echo) => ({ iris, echo });
const run = (w, t) => L.score(first.worlds[w], t, first);
save("first-rehearsal", {
  original: run(0, [f(1, 0), f(0, 1)]),
  irisSecondChoiceChanged: run(0, [f(1, 0), f(1, 1)]),
  secondWorld: run(1, [f(1, 0), f(0, 1)]),
  explanation:
    "World B changes tile 2 position 01 from + to -. Both signal strings and both seats' histories stay equal, so neither guide can tell A from B before publication.",
});
// Role views at every decision version, in both arrival orders.
for (const [a, name] of [
  [lantern, "canal"],
  [tidal, "tide"],
]) {
  const acts = JSON.parse(fs.readFileSync(`data/${name}.json`, "utf8")),
    c = acts.filter((x) => x.seat);
  const play = (flip) => {
    const order = [acts[0]];
    for (let i = 0; i < c.length; i += 2)
      order.push(...(flip ? [c[i + 1], c[i]] : [c[i], c[i + 1]]));
    order.push(acts.at(-1));
    let s = D.opening();
    return order.map((x) => {
      s = D.decide(s, x, x.seat ?? "keeper", a);
      return {
        version: s.version,
        actor: x.seat ?? "keeper",
        iris: D.project(s, "iris", a),
        echo: D.project(s, "echo", a),
        keeper: D.project(s, "keeper", a),
      };
    });
  };
  const recorded = play(false),
    reversed = play(true);
  save("role-views-" + name, {
    sameFinalPerformance:
      JSON.stringify(recorded.at(-1).keeper) ===
      JSON.stringify(reversed.at(-1).keeper),
    recorded,
    reversedActors: reversed.map((x) => x.actor),
  });
}
const maps = {};
for (const ch of L.channels) {
  const best = L.search(ch, lantern).leaders[0].policy;
  maps[ch] = lantern.weights.map((_, i) =>
    L.informationMap(best, ch, i + 1, lantern),
  );
}
save("information-maps", maps);
save("dispute", {
  conflict: L.dispute({ "iris/0//_": 1, "echo/0//_": 0 }, "silent", 2, lantern),
  continuation: L.dispute(
    { "iris/0//_": 0, "echo/0//_": 0 },
    "silent",
    2,
    lantern,
  ),
});
// A realised score that differs from its expectation, with its exact chance.
const c = L.certify(lantern, "silent"),
  n = c.entries.reduce((s, e) => s + e.weight, 0);
save(
  "realised-scores",
  c.cases.map((x, w) => {
    const by = {};
    c.entries.forEach((e) => (by[e.pay[w]] = (by[e.pay[w]] ?? 0) + e.weight));
    return {
      world: x.world,
      expected: c.expectations[w],
      outcomes: Object.entries(by).map(([score, k]) => ({
        score: +score,
        probability: L.show(L.q(BigInt(k), BigInt(n))),
      })),
    };
  }),
);
// Smallest case where a shared lottery beats every single pair.
const r = random(5);
for (let i = 1; ; i++) {
  const tile = () => Array.from({ length: 4 }, () => "+-"[r(2)]).join("");
  const a = L.parseAtlas(
    JSON.stringify({
      title: "Counterexample",
      weights: [1, 1],
      sendAfter: 1,
      worlds: ["A", "B"].map((id) => ({
        id,
        place: id,
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: [tile(), tile()],
      })),
    }),
  );
  const k = L.certify(a, "silent");
  if (
    !k.value ||
    Number(k.pureFloor) >= Number(L.mix(k.entries, "silent", a).floor)
  )
    continue;
  verify(a, k);
  save("counterexample", {
    claim: "A single pair is always as good as a lottery",
    atlas: a,
    certificate: k,
    tried: i,
    smaller:
      "None: an atlas needs at least two worlds, and two beats of weight at least 1 already give the minimum weight sum of 2.",
  });
  break;
}
// Search cost and the sealed prediction format for the live appeal.
const costs = [];
for (const [a, x] of [
  [lantern, "lantern"],
  [tidal, "tidal"],
])
  for (const ch of L.channels) {
    const t = performance.now(),
      e = L.explore(a, ch);
    costs.push({
      atlas: x,
      channel: ch,
      assignments: e.explored,
      excluded: e.excluded,
      vectors: e.front.size,
      ms: Math.round(performance.now() - t),
      heapMiB: Math.round(process.memoryUsage().heapUsed / 2 ** 20),
    });
  }
save("search-cost", {
  pruning:
    "Only a fracture removes a partial table. A fracture is permanent, so no extension can be safe.",
  costs,
});
fs.mkdirSync("evidence/generated", { recursive: true });
for (const [seed, impossible] of [
  [1, false],
  [2, false],
  [8, true],
])
  save(`generated/seed-${seed}`, generate(seed, { impossible }));
console.log(
  JSON.stringify({
    costs,
    realised: JSON.parse(fs.readFileSync("evidence/realised-scores.json")),
  }),
);
