const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const L = require("../dist/logic");
const D = require("../dist/dive");
const M = require("../dist/mail");
const { verify, allVectors } = require("../checker/verify.cjs");
const { check } = require("../checker/history.cjs");
const { generate, random } = require("../scripts/generate.cjs");
const contract = require("../docs/projection-contract.json");
const load = (n) => L.parseAtlas(fs.readFileSync(`data/${n}.json`, "utf8"));
const parse = (a) => L.parseAtlas(JSON.stringify(a));
const lantern = load("lantern"),
  tidal = load("tidal"),
  first = load("first");
const clone = structuredClone;
const f = (iris, echo) => ({ iris, echo });

const bad = {
  "unknown field": (a) => (a.extra = 1),
  "unknown world field": (a) => (a.worlds[0].secret = 1),
  "duplicate identifier": (a) => (a.worlds[1].id = "A"),
  "weight zero": (a) => (a.weights[0] = 0),
  "weight as text": (a) => (a.weights[0] = "1"),
  "sendAfter equal to H": (a) => (a.sendAfter = 3),
  "short signal": (a) => (a.worlds[0].iris = "00"),
  "bad tile": (a) => (a.worlds[0].tiles[0] = "+O-+"),
  "missing tile": (a) => a.worlds[0].tiles.pop(),
  "bad link": (a) => (a.worlds[0].link = "wet"),
  "one world": (a) => (a.worlds.length = 1),
  "blank place": (a) => (a.worlds[0].place = " "),
};
for (const [name, change] of Object.entries(bad))
  test("atlas rejects " + name, () => {
    const a = clone(lantern);
    change(a);
    assert.throws(() => parse(a), L.AtlasError);
  });
test("revision ignores world order but not content", () => {
  const a = clone(lantern);
  a.worlds.reverse();
  assert.equal(L.revision(a), L.revision(lantern));
  a.worlds[0].tiles[0] = "++++";
  assert.notEqual(L.revision(a), L.revision(lantern));
});
test("first rehearsal: 10 misses, 01 earns 5, 11 is an X", () => {
  const w = first.worlds[0],
    a = L.score(w, [f(1, 0), f(0, 1)], first);
  assert.deepEqual(
    a.log.map((r) => [r.position, r.tile, r.points]),
    [
      [2, "-", 0],
      [1, "+", 5],
    ],
  );
  assert.equal(a.eligible, 5);
  const b = L.score(w, [f(1, 0), f(1, 1)], first);
  assert.equal(b.reason, "Beat 2: X tile");
  assert.equal(b.eligible, null);
});
test("two misses fracture, a plus clears a miss, a fracture stays", () => {
  const w = { ...lantern.worlds[0], tiles: ["+---", "+---", "+---"] };
  const run = (...b) =>
    L.score(
      w,
      b.map((e) => f(0, e)),
      lantern,
    );
  assert.equal(run(1, 0, 1).broken, false);
  assert.equal(run(1, 1, 0).broken, true);
  assert.equal(run(1, 1, 0).log.length, 3);
});
test("message reaches only the receiver, only after sendAfter", () => {
  const w = lantern.worlds[3],
    t = [f(1, 0), f(0, 1)];
  const m = (seat, n, ch, x = w) =>
    L.cue(x, seat, t.slice(0, n), ch, lantern).message;
  assert.equal(m("echo", 1, "iris"), "_");
  assert.equal(m("echo", 2, "iris"), "0");
  assert.equal(m("iris", 2, "iris"), "_");
  assert.equal(m("iris", 2, "echo"), "1");
  assert.equal(m("echo", 2, "silent"), "_");
  assert.equal(m("echo", 2, "iris", { ...w, link: "lost" }), "?");
  assert.equal(L.cue(w, "iris", [f(1, 0)], "iris", lantern).key, "iris/01/1/_");
});

for (const [a, channel, floor, value, amended] of [
  [lantern, "silent", 3, "15/2", "15/2"],
  [lantern, "iris", 9, "9", "15/2"],
  [lantern, "echo", 9, "9", "15/2"],
  [tidal, "silent", 5, "25/3", "25/3"],
  [tidal, "iris", 7, "17/2", "25/3"],
  [tidal, "echo", 7, "17/2", "25/3"],
])
  test(`${a.title} ${channel}: ${floor}, ${value}, amended ${amended}`, () => {
    const c = L.certify(a, channel),
      d = L.certify(a, channel, true);
    assert.deepEqual([c.pureFloor, c.value, d.value], [floor, value, amended]);
    verify(a, c);
    verify(a, d);
  });
test("search equals independent enumeration on 120 generated cases", () => {
  let impossible = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const a = parse(generate(seed, { impossible: seed % 8 === 0 }));
    for (const ch of L.channels) {
      const mine = [...L.explore(a, ch).front.keys()].sort();
      const other = allVectors(a, L.casesOf(a), ch).vectors.map(String).sort();
      assert.deepEqual(mine, other, `seed ${seed} ${ch}`);
      verify(a, L.certify(a, ch));
      if (!mine.length) impossible++;
    }
  }
  assert.ok(impossible > 0);
});
test("winning table is the earliest of all optimal tables", () => {
  let compared = 0;
  for (let seed = 50; seed < 70; seed++) {
    const a = parse(generate(seed, { beats: 2, worlds: 2 })),
      r = L.search("iris", a),
      keys = new Set();
    if (!r.table) continue;
    for (const w of a.worlds)
      for (const t of [[], [f(0, 0)], [f(0, 1)], [f(1, 0)], [f(1, 1)]])
        for (const s of L.seats) keys.add(L.cue(w, s, t, "iris", a).key);
    const ks = [...keys];
    if (ks.length > 13) continue;
    let best = null;
    for (let m = 0; m < 2 ** ks.length; m++) {
      const p = Object.fromEntries(ks.map((k, i) => [k, (m >> i) & 1])),
        e = L.evaluate(p, "iris", a),
        top = r.leaders[0];
      if (!e.safe || e.floor !== top.floor || e.sum !== top.sum) continue;
      const used = new Set(e.rows.flatMap((x) => x.keys));
      const t = L.tableText(
        Object.fromEntries(Object.entries(p).filter(([k]) => used.has(k))),
      );
      if (best === null || t < best) best = t;
    }
    assert.equal(r.table, best, "seed " + seed);
    compared++;
  }
  assert.ok(compared >= 3);
});
test("No safe policy is different from a safe zero", () => {
  const a = clone(first);
  a.worlds.forEach((w) => (w.tiles = ["XXXX", "++++"]));
  assert.equal(L.search("silent", a).verdict, "No safe policy");
  assert.equal(L.certify(a, "silent").value, null);
  const z = clone(first);
  z.worlds[0].tiles = ["-XXX", "+XXX"];
  z.worlds[1].tiles = ["-XXX", "+XXX"];
  assert.equal(L.search("silent", z).floor, 5);
});
for (const [name, change, message] of [
  ["changed value", (c) => (c.value = "8"), /lower bound/],
  ["changed q", (c) => (c.q = ["1", "0", "0", "0"]), /upper bound: all/],
  ["dropped vector", (c) => c.safeVectors--, /vector count/],
  ["false score", (c) => c.entries[0].pay[0]++, /score vector/],
  ["unsafe policy", (c) => (c.entries[0].policy["iris/0//_"] ^= 1), /intact/],
  ["other atlas", (c) => (c.atlas = L.revision(tidal)), /atlas revision/],
  ["fewer cases", (c) => c.cases.pop(), /case order/],
])
  test("checker rejects " + name, () => {
    const c = L.certify(lantern, "silent");
    change(c);
    assert.throws(() => verify(lantern, c), message);
  });
test("mixtures need safe policies and positive shares", () => {
  assert.throws(() => L.mix([{ weight: 1, policy: {} }], "silent", lantern));
  assert.throws(() => L.mix([], "silent", lantern));
  const c = L.certify(lantern, "silent");
  assert.equal(L.mix(c.entries, "silent", lantern).exactFloor, "15/2");
});
test("independent draws at each seat change the result", () => {
  const c = L.certify(lantern, "silent"),
    r = L.independentDraw(c.entries, "silent", lantern);
  const expect = (w) =>
    r.rows.reduce((s, x) => {
      const [n, d] = x.chance.split("/").map(Number);
      return s + (n / (d ?? 1)) * x.pay[w];
    }, 0);
  const low = Math.min(...lantern.worlds.map((_, w) => expect(w)));
  assert.ok(!r.safe || low < 7.5, `independent value ${low}`);
});
test("keeper plan violates local knowledge", () => {
  const k = L.keeper(lantern);
  assert.equal(k.value, 9);
  assert.equal(
    L.localViolation(k.rows, "silent", lantern).key,
    "echo/011/00/_",
  );
});
test("dispute returns the smallest conflict or a continuation", () => {
  const at = (i, e) =>
    L.dispute({ "iris/0//_": i, "echo/0//_": e }, "silent", 2, lantern);
  assert.deepEqual(at(1, 0).conflict, ["A"]);
  assert.equal(at(0, 0).conflict, null);
  assert.ok(at(0, 0).continuation);
});
test("ticket intervals cover the range exactly once", () => {
  const c = L.certify(tidal, "silent"),
    n = c.entries.reduce((s, e) => s + e.weight, 0),
    hits = c.entries.map(() => 0);
  for (let t = 0; t < n; t++) hits[D.makeDraw("x", c, "K", () => t).entry]++;
  assert.deepEqual(
    hits,
    c.entries.map((e) => e.weight),
  );
  assert.throws(() => D.makeDraw("x", c, "K", () => 0, n));
});

// ---- dive rules ----
const open = (a, world, channel, draw) =>
  D.decide(
    D.opening(),
    { action: "open", version: 0, world, channel, mode: draw && "official" },
    "keeper",
    a,
    draw,
  );
const pick = (s, seat, bit, a) =>
  D.decide(
    s,
    { action: "choose", seat, bit, beat: s.trace.length + 1 },
    seat,
    a,
  );
test("reversed arrival gives the same performance in both recordings", () => {
  for (const [a, file] of [
    [lantern, "canal"],
    [tidal, "tide"],
  ]) {
    const acts = JSON.parse(fs.readFileSync(`data/${file}.json`, "utf8")),
      c = acts.filter((x) => x.seat);
    const run = (flip) => {
      let s = open(a, acts[0].world, acts[0].channel);
      for (let i = 0; i < c.length; i += 2)
        for (const x of flip ? [c[i + 1], c[i]] : [c[i], c[i + 1]])
          s = pick(s, x.seat, x.bit, a);
      return s;
    };
    assert.deepEqual(run(false), run(true));
    assert.equal(run(false).phase, "Awake");
  }
});
test("a fractured run still reaches Awake without a score", () => {
  let s = open(lantern, "A", "silent");
  for (let t = 0; t < 3; t++)
    s = pick(pick(s, "iris", 0, lantern), "echo", 1, lantern);
  assert.equal(s.phase, "Awake");
  assert.equal(D.project(s, "keeper", lantern).result.eligible, null);
});
test("official dive shows one seat's table and refuses other bits", () => {
  const draw = D.makeDraw("c", L.certify(lantern, "silent"), "A", () => 0),
    s = open(lantern, "A", "silent", draw),
    v = D.project(s, "iris", lantern);
  assert.throws(
    () => pick(s, "iris", 1 - v.instruction.bit, lantern),
    /instruction/,
  );
  assert.ok(Object.keys(v.table).every((k) => k.startsWith("iris/")));
  assert.equal(pick(s, "iris", v.instruction.bit, lantern).version, 2);
});
test("payloads are validated for each action", () => {
  const ok = { key: "k", action: "choose", seat: "iris", beat: 1, bit: 0 };
  D.meaning(ok);
  assert.throws(() => D.meaning({ ...ok, version: 3 }));
  assert.throws(() => D.meaning({ ...ok, beat: undefined }));
  assert.throws(() =>
    D.meaning({ key: "k", action: "publish", version: 1, world: "A" }),
  );
});

// ---- the curtain ----
/** Authorised observation computed from the raw atlas, not from project(). */
function authorised(a, s, seat) {
  const w = a.worlds.find((x) => x.id === s.world),
    t = s.trace.length,
    due = s.channel !== "silent" && s.channel !== seat && t >= a.sendAfter,
    heard =
      due && (w.link === "lost" ? "?" : s.trace[a.sendAfter - 1][s.channel]);
  return JSON.stringify([
    w[seat].slice(0, t + 1),
    s.trace.map((x) => x[seat]).join(""),
    heard,
    s.pending[seat] ?? null,
  ]);
}
function states(a, channel) {
  const out = [];
  const walk = (s) => {
    out.push(s);
    if (s.phase !== "Dreaming") return;
    for (const seat of L.seats)
      if (s.pending[seat] === undefined)
        for (const bit of [0, 1]) walk(pick(s, seat, bit, a));
  };
  for (const w of a.worlds) walk(open(a, w.id, channel));
  return out;
}
function curtain(a, channel, seat, view = (s) => D.project(s, seat, a)) {
  const groups = new Map();
  let pairs = 0;
  for (const s of states(a, channel)) {
    const k = authorised(a, s, seat),
      shown = JSON.stringify(view(s)),
      g = groups.get(k);
    if (!g) groups.set(k, { shown, worlds: new Set([s.world]), n: 1 });
    else {
      pairs += g.n++;
      g.worlds.add(s.world);
      if (g.shown !== shown) return { mismatch: [g.shown, shown], pairs };
    }
  }
  const all = [...groups.values()];
  return {
    mismatch: null,
    pairs,
    across: all.filter((g) => g.worlds.size > 1).length,
    distinct: new Set(all.map((g) => g.shown)).size === all.length,
  };
}
for (const seat of L.seats)
  test(`equal authorised histories give ${seat} identical views`, () => {
    const lost = clone(lantern);
    lost.worlds[1].link = lost.worlds[2].link = "lost";
    for (const a of [lantern, lost])
      for (const ch of L.channels) {
        const r = curtain(a, ch, seat);
        assert.equal(r.mismatch, null);
        assert.ok(r.pairs > 1000 && r.across > 5);
        assert.ok(r.distinct, "a changed observation changes the view");
      }
  });
test("the comparison detects a leaked version", () =>
  assert.ok(
    curtain(lantern, "silent", "iris", (s) => ({
      ...D.project(s, "iris", lantern),
      version: s.version,
    })).mismatch,
  ));
test("projections stay within the contract", () => {
  for (const s of states(tidal, "echo").filter((_, i) => i % 9 === 0))
    for (const who of ["iris", "echo", "keeper"]) {
      const allowed = contract[who === "keeper" ? who : "guide"][s.phase];
      for (const k of Object.keys(D.project(s, who, tidal)))
        assert.ok(allowed.includes(k), `${who} ${s.phase} ${k}`);
    }
});

// ---- annotations ----
const note =
  (op) =>
  (tag, text, seen = [], beat = 1) => ({
    tag,
    op,
    beat,
    text,
    seen,
    author: "iris",
  });
const add = note("add"),
  del = note("remove");
test("observed-remove set: any order, repeats and concurrent adds", () => {
  const ops = [
      add("a", "door"),
      add("b", "door"),
      del("r", "door", ["a"]),
      add("c", "Door"),
    ],
    want = JSON.stringify(M.visible(ops)),
    r = random(7);
  assert.deepEqual(
    M.visible(ops).map((x) => [x.text, x.tags]),
    [
      ["Door", ["c"]],
      ["door", ["b"]],
    ],
  );
  for (let i = 0; i < 50; i++) {
    const mixed = [...ops, ...ops]
      .map((o) => [r(1000), o])
      .sort((x, y) => x[0] - y[0])
      .map((x) => x[1]);
    assert.equal(JSON.stringify(M.visible(mixed)), want);
  }
});
test("a removal may precede its addition and covers only its frame", () => {
  assert.equal(M.visible([del("r", "x", ["a"]), add("a", "x")]).length, 0);
  assert.equal(M.visible([del("r", "x", ["a"], 2), add("a", "x")]).length, 1);
});

// ---- archive ----
test("intersecting corrections never change earlier answers", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = random(seed),
      a = parse(generate(seed, { beats: 3 })),
      world = a.worlds[0].id,
      trace = [0, 1, 2].map(() => f(r(2), r(2))),
      cs = [],
      ask = (n) => JSON.stringify(L.interpret(a, cs, world, trace, n)),
      seen = [ask(0)];
    for (let sequence = 1; sequence <= 6; sequence++) {
      const first = 1 + r(3),
        end = first + 1 + r(4 - first);
      const tiles = Array.from({ length: end - first }, () =>
        Array.from({ length: 4 }, () => "+-X"[r(3)]).join(""),
      );
      cs.unshift({ sequence, world, first, end, tiles });
      seen.push(ask(sequence));
      for (let n = sequence; n >= 0; n--) assert.equal(ask(n), seen[n]);
      // Independent oracle: paint the corrections one after another.
      const painted = [...a.worlds[0].tiles];
      for (const c of [...cs].reverse())
        c.tiles.forEach((t, i) => (painted[c.first - 1 + i] = t));
      assert.deepEqual(
        JSON.parse(seen[sequence]).log.map((x) => x.effectiveTile),
        painted,
      );
    }
  }
});
test("only a contiguous prefix of projections is exposed", () => {
  const v = (...n) => n.map((version) => ({ version, summary: {} }));
  const r = M.contiguous(4, v(1, 2, 4), v(1, 4));
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.next, { version: 2, state: "calculating" });
  assert.equal(M.contiguous(4, v(1, 2, 4), v(1, 2)).next.state, "missing");
});

// ---- history checker ----
const op = (id, actor, action, args, invoke, complete, status, body, key) => ({
  id,
  client: actor,
  actor,
  action,
  args,
  invoke,
  complete,
  status,
  body,
  key: key ?? id,
});
const dreaming = {
  phase: "Dreaming",
  version: 1,
  beat: 1,
  sealed: {},
  trace: [],
  receipts: {},
};
const ch = (seat, bit) => ({ seat, bit, beat: 1 });
const sealed = (seat, bit) => ({ ...ch(seat, bit), state: "sealed" });
test("history checker orders a legal history, rejects an impossible one", () => {
  const good = {
    beats: 2,
    initial: dreaming,
    ops: [
      op("1", "iris", "choose", ch("iris", 0), 0, 10, 200, sealed("iris", 0)),
      op("2", "iris", "choose", ch("iris", 1), 1, 9, 409, null),
      op("3", "echo", "choose", ch("echo", 1), 2, 8, 200, sealed("echo", 1)),
      op(
        "4",
        "iris",
        "choose",
        ch("iris", 0),
        20,
        30,
        200,
        sealed("iris", 0),
        "1",
      ),
    ],
  };
  assert.equal(check(good).verdict, "LINEARIZABLE");
  Object.assign(good.ops[1], { status: 200, body: sealed("iris", 1) });
  assert.deepEqual(check(good).failingPrefix, ["1", "2"]);
  assert.ok(check(good).contradictions.length);
});
test("history checker uses real time and lost replies", () => {
  const ops = [
    op("1", "iris", "choose", ch("iris", 0), 0, null, null, null),
    op("2", "iris", "read", {}, 5, 6, 200, {
      beat: 1,
      submitted: true,
      phase: "Dreaming",
    }),
  ];
  const h = { beats: 2, initial: dreaming, ops };
  assert.equal(check(h).verdict, "LINEARIZABLE");
  Object.assign(ops[0], { complete: 3, status: 200, body: sealed("iris", 0) });
  ops[1].body.submitted = false;
  assert.deepEqual(check(h).failingPrefix, ["1", "2"]);
});
