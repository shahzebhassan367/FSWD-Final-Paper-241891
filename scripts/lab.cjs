// node scripts/lab.cjs atlas.json silent|iris|echo action [argument]
const fs = require("node:fs");
const [
  file = "data/lantern.json",
  channel = "silent",
  action = "catalogue",
  arg,
] = process.argv.slice(2);
process.env.ATLAS_FILE = file;
const L = require("../dist/logic");
const { atlas } = L;
function run() {
  switch (action) {
    case "validate":
      return { revision: L.revision(atlas), canonical: L.canonical(atlas) };
    case "catalogue":
      return L.search(channel);
    case "lottery":
      return L.certify(atlas, channel);
    case "amended":
      return L.certify(atlas, channel, true);
    case "keeper": {
      const k = L.keeper();
      return { ...k, violation: L.localViolation(k.rows, channel) };
    }
    case "map": {
      const best = L.search(channel).leaders[0];
      return atlas.weights.map((_, i) =>
        L.informationMap(best.policy, channel, i + 1),
      );
    }
    case "dispute": // argument: beat:key=bit,key=bit
      return L.dispute(
        Object.fromEntries(
          arg
            .split(":")[1]
            .split(",")
            .map((r) => [r.split("=")[0], Number(r.split("=")[1])]),
        ),
        channel,
        Number(arg.split(":")[0]),
      );
    case "check":
      return L.mix(JSON.parse(fs.readFileSync(arg, "utf8")).entries, channel);
    default:
      throw Error(
        "Use validate, catalogue, lottery, amended, keeper, map, dispute or check",
      );
  }
}
console.log(JSON.stringify(run(), null, 2));
