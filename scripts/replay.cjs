const { opening, project, decide } = require("../dist/dive");
const events = JSON.parse(require("node:fs").readFileSync(process.argv[2]));
const at = Number(process.argv[3] ?? events.length);
if (!Number.isInteger(at) || at < 0 || at > events.length)
  throw Error("Unknown decision");
let state = opening();
for (const e of events.slice(0, at)) {
  if (e.version !== state.version + 1) throw Error("Unexpected order");
  state = decide(state, e.command, e.actor, undefined, e.snapshot?.draw);
}
console.log(
  JSON.stringify(project(state, process.argv[4] || "keeper"), null, 2),
);
