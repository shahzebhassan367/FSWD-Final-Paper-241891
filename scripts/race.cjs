// Exhibit C1 against a running server: both seats race on the last beat while
// the keeper tries to publish. Writes the raw history and the checker's result.
const fs = require("node:fs");
const { login, request } = require("./rehearsal.cjs");
const { check } = require("../checker/history.cjs");
async function main() {
  const t = {};
  for (const x of ["iris", "echo", "keeper"]) t[x] = await login(x);
  const path = "api/dive/race-" + Date.now();
  let n = 0;
  const choose = (seat, beat, bit) => ({
    key: "r" + ++n,
    action: "choose",
    seat,
    beat,
    bit,
  });
  const publish = () => ({ key: "r" + ++n, action: "publish", version: 7 });
  await request(path, t.keeper, {
    key: "open",
    action: "open",
    version: 0,
    world: "D",
    channel: "silent",
  });
  for (const beat of [1, 2])
    for (const seat of ["iris", "echo"])
      await request(path, t[seat], choose(seat, beat, 0));
  const ops = [];
  const act = async (client, actor, c) => {
    const op = {
      id: "op" + (ops.length + 1),
      client,
      order: ops.filter((o) => o.client === client).length + 1,
      key: c.key ?? null,
      actor,
      action: c.action,
      args: c,
      invoke: performance.now(),
    };
    ops.push(op);
    try {
      op.body = await request(
        path,
        t[actor],
        c.action === "read" ? undefined : c,
      );
      op.status = 200;
    } catch (e) {
      op.status = JSON.parse(e.message).statusCode;
      op.body = null;
    }
    op.complete = performance.now();
  };
  const mine = choose("iris", 3, 0);
  await Promise.all([
    act("a", "iris", mine),
    act("b", "echo", choose("echo", 3, 1)),
    act("c", "keeper", publish()),
    act("d", "iris", choose("iris", 3, 1)),
  ]);
  await act("a", "iris", mine);
  await act("d", "iris", choose("iris", 2, 0));
  await act("c", "keeper", publish());
  await act("b", "echo", { action: "read" });
  const live = await request(path, t.keeper);
  const history = {
    beats: 3,
    initial: {
      phase: "Dreaming",
      version: 5,
      beat: 3,
      sealed: {},
      trace: ["00", "00"],
      receipts: {},
    },
    ops,
    final: {
      phase: live.phase,
      version: live.version,
      trace: live.trace.map((f) => "" + f.iris + f.echo),
    },
  };
  const result = check(history);
  const altered = structuredClone(history),
    o = altered.ops.find(
      (x) => x.status === 409 && x.action === "choose" && x.args.beat === 3,
    );
  Object.assign(o, {
    status: 200,
    body: {
      seat: o.args.seat,
      beat: o.args.beat,
      bit: o.args.bit,
      state: "sealed",
    },
  });
  const lost = structuredClone(history);
  Object.assign(lost.ops[0], { complete: null, status: null, body: null });
  const receipt = await request(path + "/receipt/" + mine.key, t.iris);
  const save = (name, v) =>
    fs.writeFileSync(
      `evidence/${name}.json`,
      JSON.stringify(v, null, 2) + "\n",
    );
  save("race-history", history);
  save("race", {
    permitted: [
      "Publication succeeds only after both last choices",
      "Exactly one Iris bit is accepted",
      "Readers see both choices only after publication",
    ],
    result,
    journal: (await request(path + "/events", t.keeper)).map(
      ({ version, actor, beat, receipt }) => ({
        version,
        actor,
        beat,
        receipt,
      }),
    ),
    lostReply: { checker: check(lost), durableReceipt: receipt },
    altered: { changed: o.id, result: check(altered) },
  });
  console.log(
    result.verdict,
    result.order,
    ops.map((x) => x.status).join(),
    "altered:",
    check(altered).verdict,
    check(altered).failingPrefix,
  );
  if (result.verdict !== "LINEARIZABLE") process.exitCode = 1;
}
main();
