// Seeded workload: 100 warm-up reads, then 1,500 requests from 30 clients.
const fs = require("node:fs");
const os = require("node:os");
const { login, request } = require("./rehearsal.cjs");
const { random } = require("./generate.cjs");
const SEED = 241891;
const DIVES = 50;
async function main() {
  const r = random(SEED),
    run = "load-" + Date.now().toString(36) + "-",
    t = {};
  for (const x of ["iris", "echo", "keeper"]) t[x] = await login(x);
  const path = (n) => "api/dive/" + run + n;
  for (let n = 0; n < DIVES; n++)
    await request(path(n), t.keeper, {
      key: "open",
      action: "open",
      version: 0,
      world: "D",
      channel: "silent",
    });
  for (let n = 0; n < 100; n++) await request(path(n % DIVES), t.iris);
  const samples = [];
  const send = async (kind, url, token, body, expected = []) => {
    const start = performance.now();
    let status = 0,
      attempts = 0;
    // A lost reply is retried with the same command key, as the client does.
    while (status === 0 && attempts < 5) {
      if (attempts++) await new Promise((r) => setTimeout(r, 150 * attempts));
      try {
        await request(url, token, body);
        status = 200;
      } catch (e) {
        try {
          status = JSON.parse(e.message).statusCode ?? 0;
        } catch {
          status = 0;
        }
      }
    }
    const ok = status === 200;
    samples.push({
      kind,
      status,
      attempts,
      ms: performance.now() - start,
      outcome: ok
        ? "ok"
        : expected.includes(status)
          ? "deliberate"
          : status === 0
            ? "timeout"
            : "unexpected",
    });
  };
  const choice = (n, seat, beat) => ({
    key: `${seat}-${beat}`,
    action: "choose",
    seat,
    beat,
    bit: beat === 3 && seat === "echo" ? 1 : 0,
  });
  const reads = (kind, count, url) =>
    Array.from({ length: count }, () => () => send(kind, url(), t.iris));
  let jobs = true;
  await request("api/jobs", t.keeper, { channel: "silent" }).catch(
    () => (jobs = false),
  );
  const policy = Array.from(
    { length: 20 },
    () => () =>
      jobs
        ? send("policy", "api/jobs", t.keeper, { channel: "silent" })
        : send(
            "policy",
            path(0) + "/plan?channel=silent",
            t.keeper,
            undefined,
            [429],
          ),
  );
  const spread = (list) =>
    list
      .map((x) => [r(1e6), x])
      .sort((a, b) => a[0] - b[0])
      .map((x) => x[1]);
  const began = performance.now();
  // Three waves, one per beat: each pair is sent concurrently.
  for (let beat = 1; beat <= 3; beat++) {
    const pairs = Array.from({ length: DIVES }, (_, n) => async () => {
      await Promise.all(
        ["iris", "echo"].map((s) =>
          send("choice", path(n), t[s], choice(n, s, beat)),
        ),
      );
      if (n < (beat === 1 ? 34 : 33))
        await send("retry", path(n), t.iris, choice(n, "iris", beat));
    });
    const part = (total) =>
      Math.floor((total * beat) / 3) - Math.floor((total * (beat - 1)) / 3);
    const queue = spread([
      ...pairs,
      ...reads("live", part(980), () => path(r(DIVES))),
      ...reads("historical", part(100), () => path(r(DIVES)) + "?beat=1"),
      ...policy.splice(0, part(20)),
    ]);
    await Promise.all(
      Array.from({ length: 30 }, async () => {
        while (queue.length) await queue.pop()();
      }),
    );
  }
  const seconds = (performance.now() - began) / 1000;
  const summary = {};
  for (const kind of ["live", "historical", "choice", "retry", "policy"]) {
    const all = samples.filter((s) => s.kind === kind),
      ok = all
        .filter((s) => s.outcome === "ok")
        .map((s) => s.ms)
        .sort((a, b) => a - b);
    const tally = (o) => all.filter((s) => s.outcome === o).length;
    summary[kind] = {
      sent: all.length,
      ok: ok.length,
      p95ms: +(ok[Math.ceil(0.95 * ok.length) - 1] ?? 0).toFixed(1),
      deliberate: tally("deliberate"),
      timeouts: tally("timeout"),
      retried: all.filter((s) => s.attempts > 1).length,
      unexpected: tally("unexpected"),
    };
  }
  let decisions = 0,
    completed = 0;
  for (let n = 0; n < DIVES; n++) {
    const v = await request(path(n), t.keeper);
    decisions += v.version - 1;
    completed += v.trace.length;
  }
  const report = {
    seed: SEED,
    requests: samples.length,
    clients: 30,
    dives: DIVES,
    seconds: +seconds.toFixed(1),
    policyPath: jobs ? "queued jobs" : "bounded analysis",
    hardware: {
      cpu: os.cpus()[0].model,
      cores: os.cpus().length,
      memoryGiB: Math.round(os.totalmem() / 2 ** 30),
    },
    summary,
    reconciled: { decisions, completedPairs: completed },
  };
  fs.mkdirSync("evidence", { recursive: true });
  fs.writeFileSync(
    "evidence/workload.json",
    JSON.stringify({ ...report, samples }) + "\n",
  );
  console.log(JSON.stringify(report, null, 1));
  const bad = samples.filter(
    (s) => s.outcome === "unexpected" || s.outcome === "timeout",
  ).length;
  if (
    bad >= 15 ||
    summary.live.p95ms >= 500 ||
    decisions !== 300 ||
    completed !== 150
  )
    process.exitCode = 1;
}
main();
