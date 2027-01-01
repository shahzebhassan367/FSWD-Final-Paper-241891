const fs = require("node:fs");
const { opening, decide, project } = require("../dist/dive");
const input = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let s = opening();
const timeline = [];
for (const row of input) {
  s = decide(s, row.command, row.actor, undefined, row.snapshot?.draw);
  const views = Object.fromEntries(
    ["keeper", "iris", "echo"].map((role) => [role, project(s, role)]),
  );
  timeline.push({ version: s.version, phase: s.phase, views });
}
console.log(JSON.stringify(timeline, null, 2));
