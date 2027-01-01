const { field } = require("./rehearsal.cjs");
const fs = require("node:fs");
const name = process.argv[3] || "canal-" + Date.now();
if (!/^[a-z0-9-]{1,40}$/.test(name)) throw Error("Invalid dive name");
field(
  JSON.parse(fs.readFileSync(process.argv[2] || "data/canal.json")),
  name,
).then((events) => {
  fs.mkdirSync("exports", { recursive: true });
  fs.writeFileSync(
    "exports/" + name + ".json",
    JSON.stringify(events, null, 2),
  );
});
