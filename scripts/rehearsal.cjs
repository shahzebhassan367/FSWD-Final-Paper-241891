const assert = require("node:assert/strict");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
async function request(path, token, body, origin = base) {
  const r = await fetch(origin + "/" + path, {
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok) throw Error(JSON.stringify(v));
  return v;
}
async function login(name) {
  return (
    await request("login", "", {
      name,
      password:
        process.env[name.toUpperCase() + "_PASSWORD"] || name + "-local",
    })
  ).token;
}
/**
 * Translate a recorded command file into the protocol. Keeper actions carry the
 * journal version; choices carry the beat, which never reveals the partner.
 */
async function field(actions, id) {
  const tokens = {
    iris: await login("iris"),
    echo: await login("echo"),
    keeper: await login("keeper"),
  };
  const path = "api/dive/" + id;
  if ((await request(path, tokens.iris)).phase !== "Asleep")
    throw Error("Choose an unopened dive");
  const done = { iris: 0, echo: 0 };
  let version = 0;
  for (const cmd of actions) {
    const role = cmd.seat || "keeper";
    const reference = cmd.seat ? { beat: ++done[role] } : { version };
    const body = { ...cmd, key: crypto.randomUUID(), ...reference };
    const r = await request(path, tokens[role], body);
    assert.equal(r.accepted, true);
    version++;
  }
  const rows = await request(path + "/events", tokens.keeper);
  assert.equal(rows.length, version);
  const final = await request(path, tokens.echo);
  assert.equal(final.phase, "Published");
  console.log(id, final.phase, rows.length, "score", final.result.eligible);
  return rows;
}
module.exports = { request, login, field };
if (require.main === module)
  field(require("../data/canal.json"), "dive-" + Date.now());
