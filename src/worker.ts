import "reflect-metadata";
import { createClient } from "redis";
import { hostname } from "node:os";
import {
  db,
  edition,
  init,
  Job,
  projectEffect,
  saveCertificate,
} from "./store";
import { Dispatch, Quarantine } from "./mail";
import { certifyFront, explore, merge, Policy } from "./logic";
import { traced } from "./telemetry";
const stream = process.env.STREAM || "lucid:dispatch",
  group = "loom",
  me = process.env.WORKER || hostname() + "-" + process.pid,
  CLAIM_MS = Number(process.env.CLAIM_MS || 5000),
  LEASE_MS = Number(process.env.LEASE_MS || 8000),
  MAX_ATTEMPTS = 5;
const fault = process.env.FAULT; // rehearsal only: after-send | before-ack
type Item = { id: string; message: Record<string, string> } | null;
async function connect() {
  const c = createClient({ url: process.env.REDIS_URL });
  c.on("error", (e) => console.error("redis", e.message));
  await c.connect();
  return c;
}
type Client = Awaited<ReturnType<typeof connect>>;
async function ensure(c: Client) {
  await c.xGroupCreate(stream, group, "0", { MKSTREAM: true }).catch((e) => {
    if (!String(e).includes("BUSYGROUP")) throw e;
  });
}
/** At-least-once relay. SKIP LOCKED keeps two relays off the same rows. */
async function relay(c: Client) {
  await db.transaction(async (m) => {
    const rows: Dispatch[] = await m.query(
      "SELECT uid, trace FROM dispatch WHERE NOT sent ORDER BY created, version LIMIT 60 FOR UPDATE SKIP LOCKED",
    );
    for (const r of rows)
      await traced(
        "relay",
        {},
        () => c.xAdd(stream, "*", { uid: r.uid, trace: r.trace }),
        r.trace,
      );
    if (rows.length && fault === "after-send") process.exit(42);
    if (rows.length)
      await m.query("UPDATE dispatch SET sent=true WHERE uid = ANY($1)", [
        rows.map((r) => r.uid),
      ]);
  });
}
async function handle(c: Client, item: Item) {
  if (!item) return;
  const { uid, trace } = item.message;
  try {
    await traced("consume", {}, () => projectEffect(uid), trace);
    if (fault === "before-ack") process.exit(43);
    await c.xAck(stream, group, item.id);
  } catch (e) {
    const [p] = await c.xPendingRange(stream, group, item.id, item.id, 1);
    if (p && p.deliveriesCounter >= MAX_ATTEMPTS) {
      await db
        .createQueryBuilder()
        .insert()
        .into(Quarantine)
        .values({
          uid: String(uid ?? item.id),
          reason: String(e).slice(0, 200),
        })
        .orIgnore()
        .execute();
      await c.xAck(stream, group, item.id);
    }
  }
}
async function projections(c: Client) {
  for (;;) {
    try {
      await relay(c);
      const old = await c.xAutoClaim(stream, group, me, CLAIM_MS, "0", {
        COUNT: 20,
      });
      for (const i of old.messages) await handle(c, i as Item);
      const fresh = (await c.xReadGroup(
        group,
        me,
        { key: stream, id: ">" },
        { COUNT: 30, BLOCK: 300 },
      )) as any;
      for (const b of fresh ?? [])
        for (const i of b.messages) await handle(c, i);
    } catch (e) {
      console.error("loop", String(e));
      await new Promise((r) => setTimeout(r, 500));
      await ensure(c).catch(() => {}); // stream or group may have been lost
    }
  }
}
/** Lease with an increasing fencing token; only the newest token may write. */
export async function claim(
  holder = me,
  lease = LEASE_MS,
): Promise<Job | null> {
  const now = Date.now();
  const [rows] = await db.query(
    `UPDATE job SET holder=$1, token=token+1, lease=$2 WHERE id = (SELECT id FROM job WHERE status='running' AND lease < $3 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    [holder, now + lease, now],
  );
  return rows[0] ?? null;
}
export async function checkpoint(
  j: Job,
  next: number,
  body: string,
  lease = LEASE_MS,
) {
  const [, n] = await db.query(
    "UPDATE job SET next=$1, checkpoint=$2, lease=$3 WHERE id=$4 AND token=$5 AND status='running'",
    [next, body, Date.now() + lease, j.id, j.token],
  );
  return n === 1;
}
export async function work(j: Job) {
  const a = await edition(j.atlas),
    s = JSON.parse(j.checkpoint) as {
      explored: number;
      excluded: number;
      front: [string, Policy][];
    },
    front = new Map(s.front);
  for (let unit = j.next; unit < j.units; unit++) {
    const f = explore(a, j.channel, { unit });
    merge(front, f.front);
    s.explored += f.explored;
    s.excluded += f.excluded;
    if (
      !(await checkpoint(
        j,
        unit + 1,
        JSON.stringify({ ...s, front: [...front] }),
      ))
    )
      return "fenced";
    await new Promise((r) =>
      setTimeout(r, Number(process.env.JOB_PAUSE_MS || 5)),
    );
  }
  const id = await saveCertificate(
    certifyFront(a, j.channel, false, {
      explored: s.explored,
      excluded: s.excluded,
      front,
    }),
  );
  await db.query(
    "UPDATE job SET status='complete', certificate=$1, lease=0 WHERE id=$2 AND token=$3 AND status='running'",
    [id, j.id, j.token],
  );
  return "complete";
}
async function jobs() {
  for (;;) {
    const j = await claim().catch(() => null);
    if (j) await work(j).catch((e) => console.error("job", String(e)));
    else await new Promise((r) => setTimeout(r, 400));
  }
}
async function main() {
  await init();
  const c = await connect();
  await ensure(c);
  console.log("loom ready", me);
  if (process.env.ROLE !== "jobs") void projections(c);
  if (process.env.ROLE !== "projections") void jobs();
}
if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
