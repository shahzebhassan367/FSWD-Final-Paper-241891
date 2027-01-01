const test = require("node:test"),
  assert = require("node:assert/strict");
const { atlas, score, play, cue, evaluate } = require("../dist/logic");
const { opening, decide, project } = require("../dist/dive");
const w = atlas.worlds[0];
const cmd = { action: "open", version: 0, world: w.id, channel: "silent" };
const s = decide(opening(), cmd, "keeper");
test("first cue", () =>
  assert.equal(cue(w, "iris", [], "silent").prefix.length, 1));
test("sleeper", () => assert.equal(opening().version, 0));
test("keeper", () => assert.throws(() => decide(opening(), cmd, "echo")));
test("no score yet", () => assert.equal(score(w, []).total, 0));
test("first request", () => assert.ok(play(w, {}, "silent").need));
test("roster", () =>
  assert.equal(evaluate({}, "silent").rows.length, atlas.worlds.length));
test("frame", () =>
  assert.equal(score(w, [{ iris: 0, echo: 0 }]).log.length, 1));
test("lens", () => assert.equal(project(s, "iris").world, undefined));
test("opening version", () => assert.equal(s.version, 1));
test("seal", () => {
  const a = decide(
    s,
    { action: "choose", version: 1, seat: "echo", bit: 0 },
    "echo",
  );
  assert.equal(a.trace.length, 0);
  assert.equal(a.pending.echo, 0);
});
