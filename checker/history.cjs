// Linearizability checker with its own sequential model of one dive.
// usage: node checker/history.cjs history.json
// op: {id, client, order, key, actor, action, args, invoke, complete|null, status, body}
const MAX_OPS = 8;
const blank = {
  phase: "Asleep",
  version: 0,
  beat: 1,
  sealed: {},
  trace: [],
  receipts: {},
};
// Returns [next state, status, comparable body].
function step(s, op, beats) {
  const a = op.args || {};
  if (op.action === "read") {
    if (op.actor === "keeper" || s.phase === "Published")
      return [s, 200, { phase: s.phase, version: s.version }];
    if (s.phase === "Asleep") return [s, 200, { phase: s.phase }];
    const submitted = op.actor in s.sealed;
    return [s, 200, { phase: s.phase, beat: s.beat, submitted }];
  }
  const means = JSON.stringify(
    ["seat", "beat", "bit", "version", "world", "channel"].map((k) => a[k]),
  );
  const old = s.receipts[op.actor + "/" + op.key];
  if (old)
    return old.means === op.action + means
      ? [s, 200, old.body]
      : [s, 409, null];
  const n = structuredClone(s);
  let body;
  if (op.action === "choose") {
    if (a.seat !== op.actor) return [s, 403, null];
    if (s.phase !== "Dreaming" || a.beat !== s.beat || a.seat in s.sealed)
      return [s, 409, null];
    n.sealed[a.seat] = a.bit;
    if ("iris" in n.sealed && "echo" in n.sealed) {
      n.trace.push("" + n.sealed.iris + n.sealed.echo);
      n.sealed = {};
      n.beat++;
      if (n.trace.length === beats) n.phase = "Awake";
    }
    body = { seat: a.seat, beat: a.beat, bit: a.bit, state: "sealed" };
  } else {
    if (op.actor !== "keeper") return [s, 403, null];
    const from = op.action === "open" ? "Asleep" : "Awake";
    if (s.phase !== from || a.version !== s.version) return [s, 409, null];
    n.phase = op.action === "open" ? "Dreaming" : "Published";
    body = { phase: n.phase, version: s.version + 1 };
  }
  n.version++;
  n.receipts[op.actor + "/" + op.key] = { means: op.action + means, body };
  return [n, 200, body];
}
const agrees = (op, status, body) =>
  op.status === status &&
  (!body || Object.entries(body).every(([k, v]) => op.body?.[k] === v));
const brief = (s) => ({
  phase: s.phase,
  version: s.version,
  beat: s.beat,
  sealed: Object.keys(s.sealed),
  trace: s.trace,
});
function explain(ops, h, final) {
  const contradictions = [],
    dead = new Set();
  let explored = 0;
  function go(state, left, order) {
    const memo = JSON.stringify([state, left.map((o) => o.id)]);
    if (dead.has(memo)) return null;
    explored++;
    // An unacknowledged request may have happened or not.
    if (left.every((o) => o.complete === null)) {
      if (
        !final ||
        (final.phase === state.phase &&
          final.version === state.version &&
          final.trace.join() === state.trace.join())
      )
        return order;
      contradictions.push({
        order,
        state: brief(state),
        reason: "final state differs",
        recorded: final,
      });
    }
    // Real time: nothing may be placed before an operation that already ended.
    const horizon = Math.min(...left.map((o) => o.complete ?? Infinity));
    for (const op of left) {
      if (op.invoke > horizon) continue;
      const [next, status, body] = step(state, op, h.beats);
      if (op.complete !== null && !agrees(op, status, body)) {
        contradictions.push({
          order: [...order, op.id],
          state: brief(state),
          expected: { status, body },
          recorded: { status: op.status, body: op.body },
        });
        continue;
      }
      const rest = left.filter((o) => o !== op);
      const found = go(next, rest, [...order, op.id]);
      if (found) return found;
    }
    dead.add(memo);
    return null;
  }
  const order = go(h.initial ?? blank, ops, []);
  return { order, explored, contradictions };
}
function check(h) {
  if (h.ops.length > MAX_OPS) throw Error("At most eight operations");
  const ops = [...h.ops].sort(
    (a, b) => a.invoke - b.invoke || (a.id < b.id ? -1 : 1),
  );
  const whole = explain(ops, h, h.final);
  if (whole.order)
    return {
      verdict: "LINEARIZABLE",
      order: whole.order,
      omitted: ops.filter((o) => !whole.order.includes(o.id)).map((o) => o.id),
      explored: whole.explored,
    };
  for (let n = 1; n < ops.length; n++) {
    const r = explain(ops.slice(0, n), h, null);
    if (!r.order)
      return {
        verdict: "NOT LINEARIZABLE",
        failingPrefix: ops.slice(0, n).map((o) => o.id),
        contradictions: r.contradictions.slice(0, 12),
      };
  }
  return {
    verdict: "NOT LINEARIZABLE",
    failingPrefix: ops.map((o) => o.id),
    contradictions: whole.contradictions.slice(0, 12),
  };
}
module.exports = { check };
if (require.main === module) {
  const file = require("node:fs").readFileSync(process.argv[2], "utf8");
  const r = check(JSON.parse(file));
  console.log(JSON.stringify(r, null, 2));
  if (r.verdict !== "LINEARIZABLE") process.exitCode = 1;
}
