const assert = require("node:assert/strict");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";
async function request(path, token, body) {
  const r = await fetch(base + "/" + path, {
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
async function field(actions, id) {
  const tokens = {
    iris: await login("iris"),
    echo: await login("echo"),
    keeper: await login("keeper"),
  };
  const path = "api/dive/" + id;
  let s = await request(path, tokens.iris);
  if (s.version !== 0) throw Error("Choose an unopened dive");
  for (const cmd of actions) {
    const role = cmd.seat || "keeper";
    s = await request(path, tokens[role], {
      ...cmd,
      key: crypto.randomUUID(),
      version: s.version,
    });
  }
  const rows = await request(path + "/events", tokens.keeper);
  assert.equal(rows.length, s.version);
  console.log(id, s.phase, rows.length);
  return rows;
}
module.exports = { request, login, field };
if (require.main === module)
  field(require("../data/canal.json"), "dive-" + Date.now());
