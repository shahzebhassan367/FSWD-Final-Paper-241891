// Needs a running local server: node scripts/evidence.cjs (writes evidence/*.json)
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const L = require("../dist/logic");
const { login, request } = require("./rehearsal.cjs");
const save = (n, v) =>
  fs.writeFileSync(`evidence/${n}.json`, JSON.stringify(v, null, 2) + "\n");
const status = (p) =>
  p.then(() => 200).catch((e) => JSON.parse(e.message).statusCode);
async function main() {
  const c = L.certify(L.atlas, "silent");
  const bad = structuredClone(c);
  bad.value = "8";
  save("certificates/altered", bad);
  let out;
  try {
    out = execFileSync("node", [
      "checker/verify.cjs",
      "data/lantern.json",
      "evidence/certificates/altered.json",
    ]);
  } catch (e) {
    out = e.stdout;
  }
  save("altered-rejection", JSON.parse(out));
  save("independent-draw", L.independentDraw(c.entries, "silent"));
  const k = L.keeper();
  save("keeper-lantern", {
    ...k,
    violation: L.localViolation(k.rows, "silent"),
  });
  const t = {};
  for (const r of ["iris", "echo", "keeper"]) t[r] = await login(r);
  const id = "proof-" + Date.now(),
    path = "api/dive/" + id,
    rev = L.revision(L.atlas);
  await request("api/certificates", t.keeper, {
    atlas: rev,
    channel: "silent",
  });
  const open = {
    key: "open-1",
    action: "open",
    version: 0,
    world: "D",
    channel: "silent",
    mode: "official",
    testTicket: 0,
  };
  const a = await request(path, t.keeper, open),
    b = await request(path, t.keeper, open); // lost response, same key
  const draw1 = (await request(path, t.keeper)).draw.ticket;
  const second = await status(
    request(path, t.keeper, { ...open, key: "open-2" }),
  );
  const views = [];
  const refusals = {
    wrongSeat: await status(
      request(path, t.iris, {
        key: "x",
        action: "choose",
        seat: "echo",
        beat: 1,
        bit: 0,
      }),
    ),
    malformed: await status(
      request(path, t.iris, {
        key: "x",
        action: "choose",
        seat: "iris",
        bit: 0,
      }),
    ),
    badToken: await status(request(path, "no")),
  };
  for (let beat = 1; beat <= 3; beat++)
    for (const seat of ["iris", "echo"]) {
      const v = await request(path, t[seat]);
      views.push({ seat, ...v });
      const body = {
        key: seat + beat,
        action: "choose",
        seat,
        beat,
        bit: v.instruction.bit,
      };
      const r1 = await request(path, t[seat], body),
        r2 = await request(path, t[seat], body);
      if (JSON.stringify(r1) !== JSON.stringify(r2))
        throw Error("receipt changed");
    }
  const { version } = await request(path, t.keeper);
  await request(path, t.keeper, { key: "pub", action: "publish", version });
  save("official-dive", {
    retrySame: JSON.stringify(a) === JSON.stringify(b),
    draw1,
    secondOpen: second,
    refusals,
    views,
    published: await request(path, t.echo),
  });
  const fix = (first, end, tiles, reason) =>
    request(`api/atlases/${rev}/corrections`, t.keeper, {
      world: "D",
      first,
      end,
      tiles,
      reason,
    });
  const before = (await request(path + "/interpretation", t.iris)).latest;
  const s1 = await fix(1, 3, ["XXXX", "+--+"], "Wrong district");
  const s2 = await fix(2, 4, ["++++", "++++"], "Archivist's second reading");
  const appeal = [];
  for (const q of [s2.sequence, 0, s1.sequence])
    for (const beat of [1, 2, 3])
      appeal.push(
        await request(`${path}/evidence?beat=${beat}&sequence=${q}`, t.iris),
      );
  save("appeal", { before, appeal });
  await request(path + "/notes", t.iris, {
    tag: "n1",
    beat: 1,
    text: " door ",
    op: "add",
    seen: [],
  });
  await request(path + "/notes", t.echo, {
    tag: "n2",
    beat: 1,
    text: "door",
    op: "add",
    seen: [],
  });
  const notes = await request(path + "/notes", t.echo, {
    tag: "r1",
    beat: 1,
    text: "door",
    op: "remove",
    seen: ["n1"],
  });
  save("notes", notes);
  await request("logout", t.iris, {});
  console.log({
    id,
    second,
    refusals,
    visible: notes.visible,
    afterLogout: await status(request(path, t.iris)),
  });
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
