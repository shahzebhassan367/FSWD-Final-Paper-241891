// Independent certificate checker. Plain Node, no imports from src or dist.
// usage: node checker/verify.cjs atlas.json certificate.json
const fs = require("node:fs");
const crypto = require("node:crypto");
const SEATS = ["iris", "echo"];
function frac(s) {
  const m = /^(\d+)(?:\/(\d+))?$/.exec(String(s));
  if (!m || m[2] === "0") throw Error("bad rational " + s);
  return [BigInt(m[1]), BigInt(m[2] || 1)];
}
const cmp = (a, b) => {
  const d = a[0] * b[1] - b[0] * a[1];
  return d < 0n ? -1 : d > 0n ? 1 : 0;
};
const plus = (a, b) => [a[0] * b[1] + b[0] * a[1], a[1] * b[1]];
function reduced([n, d]) {
  let a = n,
    b = d;
  while (b) [a, b] = [b, a % b];
  return a === 1n || n === 0n;
}
function revisionOf(a) {
  const worlds = a.worlds
    .map((w) => [w.id, w.place, w.iris, w.echo, w.link, w.tiles])
    .sort((x, y) => x[0].localeCompare(y[0], "en"))
    .map(([id, place, iris, echo, link, tiles]) => ({
      id,
      place,
      iris,
      echo,
      link,
      tiles,
    }));
  const text = JSON.stringify({
    title: a.title,
    weights: a.weights,
    sendAfter: a.sendAfter,
    worlds,
  });
  return crypto.createHash("sha256").update(text).digest("hex");
}
// Run one case one decision at a time; stop at the first unassigned history.
function run(a, c, table, mode) {
  const w = a.worlds.find((x) => x.id === c.world);
  const mine = { iris: "", echo: "" };
  let sum = 0,
    missed = false;
  for (let t = 1; t <= a.weights.length; t++) {
    const bits = [];
    for (const s of SEATS) {
      let heard = "_";
      if (mode !== "silent" && mode !== s && t > a.sendAfter)
        heard = c.link === "lost" ? "?" : mine[mode][a.sendAfter - 1];
      const key = `${s}/${w[s].substring(0, t)}/${mine[s]}/${heard}`;
      if (!Object.hasOwn(table, key)) return { ask: key };
      bits.push(table[key]);
    }
    mine.iris += bits[0];
    mine.echo += bits[1];
    const mark = w.tiles[t - 1].charAt(parseInt("" + bits[0] + bits[1], 2));
    if (mark === "X" || (mark === "-" && missed)) return { dead: t };
    missed = mark === "-";
    if (mark === "+") sum += a.weights[t - 1];
  }
  return { sum };
}
// Complete safe space by on-demand tables, one case after another.
function allVectors(a, cases, mode) {
  const out = new Set(),
    table = {};
  let visited = 0;
  (function go(i, done) {
    visited++;
    if (i === cases.length) return void out.add(done.join(","));
    const r = run(a, cases[i], table, mode);
    if (r.dead) return;
    if (r.ask) {
      for (const b of [0, 1]) {
        table[r.ask] = b;
        go(i, done);
      }
      delete table[r.ask];
      return;
    }
    go(i + 1, [...done, r.sum]);
  })(0, []);
  return { vectors: [...out].map((s) => s.split(",").map(Number)), visited };
}
function verify(a, cert) {
  const passed = [];
  const need = (ok, statement) => {
    if (!ok) throw Object.assign(Error(statement), { passed });
    passed.push(statement);
  };
  need(cert.format === "lucid-certificate/1", "format is supported");
  need(cert.atlas === revisionOf(a), "certificate names this atlas revision");
  need(["silent", "iris", "echo"].includes(cert.channel), "mode is valid");
  const want = [];
  for (const w of [...a.worlds].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    want.push(w.id + w.link);
    if (cert.amended && w.link === "clear") want.push(w.id + "lost");
  }
  need(
    want.join() === cert.cases.map((c) => c.world + c.link).join(),
    "case order covers every world and permitted link state",
  );
  const space = allVectors(a, cert.cases, cert.channel);
  need(
    space.vectors.length === cert.safeVectors,
    `claimed safe vector count ${cert.safeVectors} equals reconstructed ${space.vectors.length}`,
  );
  if (!space.vectors.length) {
    need(
      cert.verdict === "No safe policy" && cert.value === null,
      "impossibility verdict",
    );
    return { passed, visited: space.visited, value: null };
  }
  need(cert.verdict === "Optimal", "verdict is Optimal");
  const V = frac(cert.value);
  need(reduced(V), "value is reduced");
  need(
    cert.entries.length &&
      cert.entries.every((e) => Number.isSafeInteger(e.weight) && e.weight > 0),
    "ticket counts are positive integers",
  );
  const total = cert.entries.reduce((s, e) => s + BigInt(e.weight), 0n);
  const pays = cert.entries.map((e, n) => {
    need(
      Object.values(e.policy).every((b) => b === 0 || b === 1),
      `policy ${n + 1} is a deterministic bit table`,
    );
    const pay = cert.cases.map((c) => run(a, c, e.policy, cert.channel).sum);
    need(
      pay.every((x) => x !== undefined),
      `policy ${n + 1} is complete and intact in every case`,
    );
    need(
      pay.join() === e.pay.join(),
      `policy ${n + 1} score vector is ${pay.join()}`,
    );
    const p = frac(e.probability);
    need(
      reduced(p) && p[0] * total === BigInt(e.weight) * p[1],
      `policy ${n + 1} probability matches its tickets`,
    );
    return pay;
  });
  cert.cases.forEach((c, i) => {
    const sum = cert.entries.reduce(
      (s, e, n) => s + BigInt(e.weight) * BigInt(pays[n][i]),
      0n,
    );
    need(
      cmp([sum, total], V) >= 0,
      `lower bound: ${c.world}/${c.link} expects at least ${cert.value}`,
    );
  });
  const q = cert.q.map(frac);
  need(q.length === cert.cases.length, "q has one weight per case");
  need(cmp(q.reduce(plus, [0n, 1n]), [1n, 1n]) === 0, "q sums to one");
  const against = (pay) =>
    pay.reduce((s, x, i) => plus(s, [q[i][0] * BigInt(x), q[i][1]]), [0n, 1n]);
  const worse = space.vectors.find((v) => cmp(against(v), V) > 0);
  need(
    !worse,
    `upper bound: all ${space.vectors.length} safe vectors average at most ${cert.value} against q` +
      (worse ? `; counterexample [${worse}]` : ""),
  );
  pays.forEach((p, n) =>
    need(cmp(against(p), V) === 0, `policy ${n + 1} attains the upper bound`),
  );
  return { passed, visited: space.visited, value: cert.value };
}
module.exports = { verify, allVectors, run, revisionOf };
if (require.main === module) {
  const [atlas, cert] = process.argv
    .slice(2, 4)
    .map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  try {
    console.log(
      JSON.stringify({ verdict: "ACCEPTED", ...verify(atlas, cert) }, null, 2),
    );
  } catch (e) {
    console.log(
      JSON.stringify(
        { verdict: "REJECTED", firstRejected: e.message, passed: e.passed },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  }
}
