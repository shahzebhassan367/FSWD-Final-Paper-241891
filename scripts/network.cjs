// Checks against the Compose address: replicas, sessions, jobs, corrections.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const base = process.env.BASE_URL || "http://127.0.0.1:8080";
const sql = (q) =>
  execFileSync("docker", [
    "compose",
    "exec",
    "-T",
    "db",
    "psql",
    "-U",
    "logic",
    "-d",
    "logic",
    "-Atqc",
    q,
  ])
    .toString()
    .trim();
const call = async (path, token, body) => {
  const r = await fetch(base + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: body && JSON.stringify(body),
  });
  return {
    status: r.status,
    node: r.headers.get("x-node"),
    body: await r.json(),
  };
};
const login = (name) =>
  call("login", "", {
    name,
    password: process.env[name.toUpperCase() + "_PASSWORD"],
  });
const until = async (fn) => {
  for (let i = 0; i < 120; i++, await new Promise((r) => setTimeout(r, 120)))
    if (await fn()) return;
  throw Error("timed out");
};
async function main() {
  const t = {},
    out = {};
  for (const x of ["iris", "echo", "keeper"])
    t[x] = (await login(x)).body.token;
  const id = "net-" + Date.now(),
    p = "api/dive/" + id;
  const c = {
    key: "o",
    action: "open",
    version: 0,
    world: "B",
    channel: "silent",
  };
  // Concurrent openings when no row exists.
  const opens = await Promise.all(
    [c, c, { ...c, key: "o2" }, { ...c, key: "o3" }].map((b) =>
      call(p, t.keeper, b),
    ),
  );
  const won = opens.filter((r) => r.status === 200);
  assert.equal(new Set(won.map((r) => JSON.stringify(r.body))).size, 1);
  assert.equal(sql(`select count(*) from decision where dive='${id}'`), "1");
  out.concurrentOpen = opens.map((r) => r.status);
  // The same permitted view from both replicas.
  const seen = new Map();
  for (let i = 0; i < 8; i++) {
    const r = await call(p, t.iris);
    seen.set(r.node, JSON.stringify(r.body));
  }
  assert.equal(seen.size, 2);
  assert.equal(new Set(seen.values()).size, 1);
  out.replicasWithSameView = seen.size;
  for (let beat = 1; beat <= 3; beat++) {
    const r = await Promise.all(
      ["iris", "echo"].map((seat) =>
        call(p, t[seat], {
          key: "k" + beat,
          action: "choose",
          seat,
          beat,
          bit: 0,
        }),
      ),
    );
    assert.deepEqual(
      r.map((x) => x.status),
      [200, 200],
    );
  }
  await call(p, t.keeper, { key: "p", action: "publish", version: 7 });
  // Corrections become projections through the two workers.
  const rev = (await call("api/atlas", t.keeper)).body.revision;
  const fix = async (first, tiles) =>
    (
      await call(`api/atlases/${rev}/corrections`, t.keeper, {
        world: "B",
        first,
        end: first + 2,
        tiles,
        reason: "appeal",
      })
    ).body.sequence;
  const s1 = await fix(1, ["-XX+", "-+++"]),
    s2 = await fix(2, ["+---", "-+--"]);
  const totals = {};
  for (const q of [s2, 0, s1]) {
    let b;
    await until(
      async () =>
        (b = (await call(`${p}/bulletins?sequence=${q}`, t.iris)).body).next ===
        null,
    );
    const e = (await call(`${p}/evidence?beat=3&sequence=${q}`, t.iris)).body;
    assert.equal(b.rows[7].summary.total, e.cumulative);
    totals[q === 0 ? "original" : q === s1 ? "first" : "second"] = {
      score: e.cumulative,
      fractured: e.fractured,
      source: e.source,
    };
  }
  out.appeal = totals;
  // Pause, resume, cancel, and a stale fencing token.
  const tidal = (await call("api/atlases", t.keeper)).body.find((a) =>
    /Tide/.test(a.title),
  ).id;
  const job = (
    await call("api/jobs", t.keeper, { atlas: tidal, channel: "iris" })
  ).body.id;
  await call(`api/jobs/${job}/pause`, t.keeper, {});
  const row = () =>
    sql(`select status,token,next from job where id='${job}'`).split("|");
  const paused = row();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(row()[2], paused[2]);
  const claim = () =>
    sql(
      `update job set token=token+1, holder='lab' where id='${job}' returning token`,
    );
  const A = claim(),
    B = claim();
  await call(`api/jobs/${job}/resume`, t.keeper, {});
  const stale = sql(
    `with u as (update job set next=99 where id='${job}' and token=${A} and status='running' returning 1) select count(*) from u`,
  );
  assert.equal(stale, "0");
  await until(() => row()[0] === "complete");
  const cert = (await call("api/certificates", t.keeper)).body.find(
    (x) => x.atlas === tidal && x.channel === "iris" && !x.amended,
  );
  assert.equal(cert.body.value, "17/2");
  out.job = {
    pausedAt: paused,
    tokenA: A,
    tokenB: B,
    rowsWrittenByStaleToken: +stale,
    final: row(),
    value: cert.body.value,
  };
  const other = (
    await call("api/jobs", t.keeper, { atlas: tidal, channel: "echo" })
  ).body.id;
  await call(`api/jobs/${other}/cancel`, t.keeper, {});
  assert.equal(
    (await call(`api/jobs/${other}/resume`, t.keeper, {})).status,
    409,
  );
  // Sign-out reaches both replicas.
  await call("logout", t.iris, {});
  const closed = [];
  for (let i = 0; i < 4; i++) closed.push(await call(p, t.iris));
  assert.ok(closed.every((r) => r.status === 401));
  out.signOut = {
    replicas: new Set(closed.map((r) => r.node)).size,
    status: 401,
  };
  fs.writeFileSync(
    "evidence/network/checks.json",
    JSON.stringify(out, null, 2) + "\n",
  );
  console.log(JSON.stringify(out));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
