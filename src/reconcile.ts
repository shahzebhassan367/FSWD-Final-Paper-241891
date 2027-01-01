import "reflect-metadata";
import { db, init, projectEffect } from "./store";
import { Dispatch } from "./mail";
// Rebuild every missing projection straight from PostgreSQL. Redis is not needed.
async function main() {
  await init();
  const rows = await db
    .getRepository(Dispatch)
    .find({ order: { created: "ASC" } });
  const have = new Set(
    (await db.query("SELECT uid FROM bulletin")).map(
      (r: { uid: string }) => r.uid,
    ),
  );
  const missing = rows.filter((r) => !have.has(r.uid));
  for (const r of missing) await projectEffect(r.uid);
  console.log(
    JSON.stringify({ expected: rows.length, rebuilt: missing.length }),
  );
  process.exit(0);
}
void main();
