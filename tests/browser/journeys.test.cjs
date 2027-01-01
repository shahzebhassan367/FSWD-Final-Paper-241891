// Three journeys in installed Chrome, each with isolated profiles.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");
const port = 3400 + (process.pid % 500),
  url = "http://127.0.0.1:" + port;
let server, browser, dir;
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lucid-ui-"));
  server = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_FILE: path.join(dir, "ui.sqlite"),
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(url + "/ready").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch({ channel: "chrome" });
});
test.after(async () => {
  await browser?.close();
  server?.kill();
});
async function enter(role, dive, width = 390) {
  const c = await browser.newContext({
    viewport: { width, height: 844 },
    reducedMotion: "reduce",
  });
  const p = await c.newPage();
  p.setDefaultTimeout(8000);
  await p.goto(url);
  await p.getByLabel("Seat").selectOption(role);
  await p.getByLabel("Passphrase").fill(role + "-local");
  await p.getByLabel("Dive").fill(dive);
  await p.keyboard.press("Enter");
  await p.getByTestId("phase").waitFor();
  return p;
}
async function open(k, world, channel) {
  await k.getByLabel("World").selectOption(world);
  await k.getByLabel("Message mode").selectOption(channel);
  await k.getByRole("button", { name: "Open dive" }).click();
  await k.getByText("0 of 3 pairs").waitFor();
}
const pick = async (p, beat, bit) => {
  await p.getByText(`Beat ${beat} of 3`).waitFor();
  await p.getByRole("button", { name: bit ? /release/ : /hold/ }).click();
};
test("a complete guide journey at 390 pixels, by keyboard", async () => {
  const k = await enter("keeper", "ui-one", 1366),
    i = await enter("iris", "ui-one"),
    e = await enter("echo", "ui-one");
  await open(k, "D", "iris");
  for (const [n, [a, b]] of [
    [0, 0],
    [1, 0],
    [0, 1],
  ].entries()) {
    await i.getByText(`Beat ${n + 1} of 3`).waitFor();
    await i.getByRole("button", { name: a ? /release/ : /hold/ }).focus();
    await i.keyboard.press("Enter");
    if (n === 2)
      assert.match(
        await e.getByTestId("message").innerText(),
        /your partner chose release/,
      );
    await pick(e, n + 1, b);
  }
  await k.getByRole("button", { name: "Publish memory" }).click();
  await i.getByRole("link", { name: "Open the record" }).click();
  await i.getByRole("button", { name: "Step" }).click();
  await i.getByText("Beat 1 of 3").waitFor();
  assert.match(
    await i.locator("h2").first().innerText(),
    /World D, Bell market: 7/,
  );
  assert.equal(
    await i.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
});
test("offline draft, reload, and a second profile that answered first", async () => {
  const k = await enter("keeper", "ui-two", 1366),
    i = await enter("iris", "ui-two"),
    other = await enter("iris", "ui-two"),
    e = await enter("echo", "ui-two");
  await open(k, "A", "silent");
  await i.getByText("Beat 1 of 3").waitFor();
  await i.context().setOffline(true);
  await pick(i, 1, 1);
  await i.getByText("Choice drafted on this device").waitFor();
  assert.equal(await e.getByText("Choice drafted").count(), 0);
  await pick(other, 1, 0);
  await other.getByText("Choice sealed", { exact: true }).waitFor();
  await i.context().setOffline(false);
  await i.goto(url + "/theatre");
  await i.locator(".tag.superseded").waitFor();
  await pick(e, 1, 0);
  await other.locator(".tag.resolved").waitFor();
  await i.getByText("Beat 2 of 3").waitFor();
  assert.match(await i.getByTestId("history").innerText(), /^iris\/00\/0\/_$/);
});
test("policy matrix, comparison and certificate at 1366 pixels", async () => {
  const k = await enter("keeper", "ui-three", 1366);
  await k.getByRole("link", { name: "Policy lab" }).click();
  await k.getByRole("button", { name: "Search policies" }).click();
  await k.getByText("32 distinct safe vectors").waitFor();
  await k.getByRole("button", { name: /Policy 1, world A/ }).click();
  await k.getByRole("heading", { name: /Policy 1 in world A/ }).waitFor();
  const a = await k.getByLabel("Policy A").boundingBox(),
    b = await k.getByLabel("Policy B").boundingBox();
  assert.ok(b.x > a.x + a.width - 1 && Math.abs(a.y - b.y) < 2);
  await k.getByRole("link", { name: "Certificates" }).click();
  await k.getByRole("button", { name: "Certify silent" }).click();
  await k.getByRole("button", { name: "15/2" }).first().click();
  await k.getByRole("heading", { name: "silent: 15/2" }).waitFor();
});
