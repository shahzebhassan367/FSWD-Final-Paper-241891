import "reflect-metadata";
import { createClient } from "redis";
import { db, Decision } from "./store";
import { Dispatch, Bulletin } from "./mail";
import { score, atlas } from "./logic";
import { hostname } from "node:os";
const stream = "lucid:dispatch",
  group = "loom";
async function run() {
  await db.initialize();
  const client = createClient({ url: process.env.REDIS_URL });
  client.on("error", (e) => console.error(e.message));
  await client.connect();
  try {
    await client.xGroupCreate(stream, group, "0", { MKSTREAM: true });
  } catch (e) {
    if (!String(e).includes("BUSYGROUP")) throw e;
  }
  for (;;) {
    const pending = await db
      .getRepository(Dispatch)
      .find({ where: { sent: false }, take: 40, order: { version: "ASC" } });
    for (const row of pending) {
      await client.xAdd(stream, "*", { uid: row.uid });
      await db.getRepository(Dispatch).update(row.uid, { sent: true });
    }
    const batches = (await client.xReadGroup(
      group,
      hostname(),
      { key: stream, id: ">" },
      { COUNT: 12, BLOCK: 1000 },
    )) as unknown as
      { messages: { id: string; message: { uid: string } }[] }[] | null;
    for (const batch of batches ?? [])
      for (const item of batch.messages) {
        const { uid } = item.message;
        const job = await db.getRepository(Dispatch).findOneByOrFail({ uid });
        const event = await db
          .getRepository(Decision)
          .findOneByOrFail({ dive: job.dive, version: job.version });
        const summary = score(
          atlas.worlds.find((w) => w.id === event.snapshot.world)!,
          event.snapshot.trace,
        );
        await db
          .getRepository(Bulletin)
          .save({ uid, dive: job.dive, version: job.version, summary });
        await client.xAck(stream, group, item.id);
        console.log(
          JSON.stringify({ uid, offset: item.id, worker: hostname() }),
        );
      }
  }
}
run().catch((e) => {
  console.error(e);
  process.exit(1);
});
