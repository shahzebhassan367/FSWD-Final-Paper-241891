const fs = require("node:fs");
const [
  file = "data/lantern.json",
  channel = "silent",
  action = "catalogue",
  arg,
] = process.argv.slice(2);
process.env.ATLAS_FILE = file;
const { atlas, search, evaluate, mix } = require("../dist/logic");
function lottery(iterations) {
  const { leaders } = search(channel);
  if (!leaders.length) return { entries: [] };
  const plays = leaders.map(() => 0);
  const pressure = atlas.worlds.map(() => 1);
  const earned = atlas.worlds.map(() => 0);
  for (let i = 0; i < iterations; i++) {
    const utilities = leaders.map((p) =>
      p.pay.reduce((s, n, j) => s + pressure[j] * n, 0),
    );
    const chosen = utilities.indexOf(Math.max(...utilities));
    plays[chosen]++;
    leaders[chosen].pay.forEach((n, j) => (earned[j] += n));
    pressure[earned.indexOf(Math.min(...earned))]++;
  }
  const entries = leaders
    .map((p, i) => ({ policy: p.policy, weight: plays[i] }))
    .filter((r) => r.weight);
  return { channel, entries, pressure, ...mix(entries, channel) };
}
function run() {
  switch (action) {
    case "catalogue":
      return search(channel);
    case "lottery":
      return lottery(Number(arg || 1000));
    case "check": {
      const doc = JSON.parse(fs.readFileSync(arg, "utf8"));
      return {
        summary: mix(doc.entries, channel),
        entries: doc.entries.map((p) => evaluate(p.policy, channel)),
      };
    }
    default:
      throw Error("Use catalogue, lottery or check");
  }
}
console.log(JSON.stringify(run(), null, 2));
