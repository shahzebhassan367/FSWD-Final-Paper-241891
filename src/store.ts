import { existsSync, readFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import {
  Column,
  DataSource,
  Entity,
  EntityManager,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from "typeorm";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Counter, Histogram } from "prom-client";
import { Bulletin, Dispatch, effectId, MarginNote, Quarantine } from "./mail";
import {
  atlas,
  Atlas,
  atlasSource,
  canonical,
  Certificate,
  Correction as Patch,
  interpret,
  parseAtlas,
  revision,
  sha,
  unitCount,
} from "./logic";
import {
  Command,
  decide,
  makeDraw,
  meaning,
  opening,
  receipt,
  State,
} from "./dive";
import { Theatre1767225600000 } from "./migrations";
import { traced, traceparent } from "./telemetry";
@Entity()
export class Edition {
  @PrimaryColumn() id!: string;
  @Column() title!: string;
  @Column("text") canonical!: string;
  @Column("text") original!: string; // base64 of the submitted bytes
}
@Entity("certificate")
export class CertificateRow {
  @PrimaryColumn() id!: string;
  @Column() atlas!: string;
  @Column() channel!: string;
  @Column() amended!: boolean;
  @Column("simple-json") body!: Certificate;
}
@Entity()
export class Dive {
  @PrimaryColumn() id!: string;
  @Column() atlas!: string;
  @Column({ type: "varchar", nullable: true }) parent!: string | null;
  @Column() phase!: string;
  @Column() version!: number;
  /** Epoch milliseconds since one half of a pair has been waiting, or 0. */
  @Column({ type: "float", default: 0 }) waiting!: number;
  @Column("simple-json") state!: State;
}
@Entity("draw")
export class DrawRow {
  @PrimaryColumn() dive!: string;
  @Column() certificate!: string;
  @Column() method!: string;
  @Column() ticket!: number;
  @Column() tickets!: number;
}
@Entity()
@Index(["dive", "version"], { unique: true })
@Index(["dive", "actor", "key"], { unique: true })
@Index(["dive", "beat", "seat"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() dive!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column({ type: "varchar", nullable: true }) seat!: string | null;
  @Column({ type: "integer", nullable: true }) beat!: number | null;
  @Column("simple-json") command!: Command;
  @Column("text") meaning!: string;
  @Column("simple-json") receipt!: object;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
}
@Entity()
export class Correction implements Patch {
  @PrimaryColumn() atlas!: string;
  @PrimaryColumn() sequence!: number;
  @Column() world!: string;
  @Column() first!: number;
  @Column() end!: number;
  @Column("simple-json") tiles!: string[];
  @Column() author!: string;
  @Column() reason!: string;
  @Column() at!: string;
}
@Entity()
export class Sitting {
  @PrimaryColumn() id!: string;
  @Column() role!: string;
  @Column() refresh!: string;
  @Column("float") expires!: number;
  @Column({ default: false }) revoked!: boolean;
}
@Entity()
export class Job {
  @PrimaryColumn() id!: string;
  @Column() atlas!: string;
  @Column() channel!: string;
  @Column() status!: string;
  @Column({ default: "" }) holder!: string;
  @Column({ default: 0 }) token!: number;
  @Column({ type: "float", default: 0 }) lease!: number;
  @Column({ default: 0 }) next!: number;
  @Column() units!: number;
  @Column("text") checkpoint!: string;
  @Column({ type: "varchar", nullable: true }) certificate!: string | null;
}
export const url = process.env.DATABASE_URL;
const common = {
  entities: [
    Edition,
    CertificateRow,
    Dive,
    DrawRow,
    Decision,
    Correction,
    Sitting,
    Job,
    MarginNote,
    Dispatch,
    Bulletin,
    Quarantine,
  ],
};
export const db = new DataSource(
  url
    ? {
        type: "postgres",
        url,
        ...common,
        migrations: [Theatre1767225600000],
        extra: { max: 20 },
      }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "lucid.sqlite",
        autoSave: true,
        synchronize: true,
        ...common,
      },
);
const hits = new Counter({
  name: "lucid_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "lucid_decisions_total",
  help: "Decisions",
  labelNames: ["action"],
});
const waits = new Histogram({
  name: "lucid_lock_wait_seconds",
  help: "Advisory lock wait",
  buckets: [0.001, 0.005, 0.02, 0.1, 0.5, 2],
});
const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => {});
const lock = async (m: EntityManager, name: string) => {
  if (!url) return;
  const stop = waits.startTimer();
  await m.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [name]);
  stop();
};
export async function addEdition(source: string, a = parseAtlas(source)) {
  const id = revision(a);
  await db
    .createQueryBuilder()
    .insert()
    .into(Edition)
    .values({
      id,
      title: a.title,
      canonical: canonical(a),
      original: Buffer.from(source).toString("base64"),
    })
    .orIgnore()
    .execute();
  return id;
}
export async function init() {
  await db.initialize();
  if (url) {
    // Replicas start together: one migrates while the other waits.
    const r = db.createQueryRunner();
    await r.query("SELECT pg_advisory_lock(7310)");
    try {
      await db.runMigrations();
    } finally {
      await r.query("SELECT pg_advisory_unlock(7310)");
      await r.release();
    }
  }
  await addEdition(atlasSource, atlas);
  for (const f of ["data/lantern.json", "data/tidal.json"])
    if (existsSync(f)) await addEdition(readFileSync(f, "utf8"));
  if (cache) void cache.connect().catch(() => {});
}
const editions = new Map<string, Atlas>(); // revisions are immutable
export async function edition(id?: string): Promise<Atlas> {
  if (!id) return atlas;
  const known = editions.get(id);
  if (known) return known;
  const row = await db.getRepository(Edition).findOneBy({ id });
  if (!row) throw new NotFoundException("Unknown atlas revision");
  const a = JSON.parse(row.canonical) as Atlas;
  if (editions.size > 64) editions.clear();
  editions.set(id, a);
  return a;
}
export async function saveCertificate(body: Certificate, m = db.manager) {
  const id = sha(JSON.stringify(body));
  await m
    .createQueryBuilder()
    .insert()
    .into(CertificateRow)
    .values({
      id,
      atlas: body.atlas,
      channel: body.channel,
      amended: body.amended,
      body: body as any,
    })
    .orIgnore()
    .execute();
  return (
    await m.getRepository(CertificateRow).findOneByOrFail({
      atlas: body.atlas,
      channel: body.channel,
      amended: body.amended,
    })
  ).id;
}
const sqlTail = { run: Promise.resolve() as Promise<unknown> };
/** SQL.js has one connection, so its transactions are queued in process. */
function transact<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
  if (url) return db.transaction(fn);
  const op = sqlTail.run.then(() => db.transaction(fn));
  sqlTail.run = op.catch(() => {});
  return op;
}
const outbox = (dive: string, version: number, sequence: number) => ({
  uid: effectId(dive, version, sequence),
  dive,
  version,
  sequence,
  kind: "score",
  sent: false,
  done: false,
  trace: traceparent(),
  created: Date.now(),
});
@Injectable()
export class Ledger {
  events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { dive: id }, order: { version: "ASC" } });
  }
  /** The live pointer always comes from PostgreSQL; only immutable versions are cached. */
  async read(id: string, cut?: number): Promise<State> {
    const head = await db
      .getRepository(Dive)
      .findOne({ where: { id }, select: { id: true, version: true } });
    const live = head?.version ?? 0,
      v = cut ?? live;
    if (!Number.isInteger(v) || v < 0 || v > live)
      throw new BadRequestException("Unknown version");
    if (!v) return opening();
    const k = `lucid:2:state:${id}:${v}`;
    const cached = cache?.isReady ? await cache.get(k).catch(() => null) : null;
    hits.inc({ result: cached ? "hit" : cache?.isReady ? "miss" : "bypass" });
    if (cached) return JSON.parse(cached);
    const { snapshot } = await db.getRepository(Decision).findOneOrFail({
      where: { dive: id, version: v },
      select: { seq: true, snapshot: true },
    });
    if (cache?.isReady)
      await cache
        .set(k, JSON.stringify(snapshot), { EX: 120 })
        .catch(() => null);
    return snapshot;
  }
  /**
   * Lock order: dive advisory lock, dive row, then atlas advisory lock (publish).
   * Corrections take only the atlas lock, so no cycle is possible.
   */
  apply(id: string, c: Command, actor: string) {
    const means = meaning(c);
    return traced("transaction", { "dive.action": c.action }, async () => {
      const out = await transact(async (m) => {
        await lock(m, "dive:" + id);
        const journal = m.getRepository(Decision),
          prev = await journal.findOneBy({ dive: id, actor, key: c.key });
        if (prev) {
          if (prev.meaning !== means)
            throw new ConflictException(
              "This key was used for a different command",
            );
          return { receipt: prev.receipt, fresh: false };
        }
        const row = await m.getRepository(Dive).findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        const before = row?.state ?? opening(),
          a = await edition(row?.atlas ?? c.atlas);
        const plan = decide(before, c, actor, a); // refuse before any draw
        let next = plan;
        if (c.action === "open") {
          if (c.parent) {
            const p = await m.getRepository(Dive).findOneBy({ id: c.parent });
            if (p?.phase !== "Published")
              throw new ConflictException("Parent must be a published dive");
          }
          if (c.mode === "official") {
            const cert = await m
              .getRepository(CertificateRow)
              .findOneBy(
                c.certificate
                  ? { id: c.certificate }
                  : { atlas: plan.atlas!, channel: c.channel!, amended: false },
              );
            if (
              !cert ||
              cert.atlas !== plan.atlas ||
              cert.channel !== c.channel
            )
              throw new ConflictException(
                "Certify this atlas and channel first",
              );
            next = decide(
              before,
              c,
              actor,
              a,
              makeDraw(
                cert.id,
                cert.body as any,
                c.world!,
                (n) => randomInt(n),
                c.testTicket,
              ),
            );
          }
        }
        const half = Object.keys(next.pending).length === 1;
        await m.getRepository(Dive).save({
          id,
          atlas: next.atlas!,
          parent: next.parent ?? null,
          phase: next.phase,
          version: next.version,
          waiting: half ? Date.now() : 0,
          state: next,
        });
        if (next.draw && c.action === "open")
          await m.insert(DrawRow, {
            dive: id,
            certificate: next.draw.certificate,
            method: next.draw.method,
            ticket: next.draw.ticket,
            tickets: next.draw.tickets,
          });
        const r = receipt(next, c, actor, id);
        await journal.insert({
          dive: id,
          version: next.version,
          key: c.key,
          actor,
          seat: c.seat ?? null,
          beat: c.seat ? c.beat! : null,
          command: c,
          meaning: means,
          receipt: r,
          snapshot: next as any,
          at: new Date().toISOString(),
        });
        await m.insert(Dispatch, outbox(id, next.version, 0));
        if (c.action === "publish") {
          await lock(m, "atlas:" + next.atlas);
          const cs = await m
            .getRepository(Correction)
            .findBy({ atlas: next.atlas! });
          for (const x of cs)
            for (let v = 1; v <= next.version; v++)
              await m.insert(Dispatch, outbox(id, v, x.sequence));
        }
        return { receipt: r, fresh: true };
      });
      if (out.fresh) commits.inc({ action: c.action });
      return out.receipt;
    });
  }
  correct(
    rev: string,
    input: Omit<Patch, "sequence"> & { reason: string },
    author: string,
  ) {
    return transact(async (m) => {
      const a = await edition(rev);
      if (!a.worlds.some((w) => w.id === input.world))
        throw new BadRequestException("Unknown world");
      if (
        input.end > a.weights.length + 1 ||
        input.first >= input.end ||
        input.tiles.length !== input.end - input.first
      )
        throw new BadRequestException("Supply one tile for each covered beat");
      await lock(m, "atlas:" + rev);
      const repo = m.getRepository(Correction),
        sequence = (await repo.countBy({ atlas: rev })) + 1;
      const row = {
        ...input,
        atlas: rev,
        sequence,
        author,
        at: new Date().toISOString(),
      };
      await repo.insert(row);
      for (const d of await m.getRepository(Dive).find({
        where: { atlas: rev, phase: "Published" },
        select: { id: true, version: true },
      }))
        for (let v = 1; v <= d.version; v++)
          await m.insert(Dispatch, outbox(d.id, v, sequence));
      return row;
    });
  }
  corrections(rev: string) {
    return db
      .getRepository(Correction)
      .find({ where: { atlas: rev }, order: { sequence: "ASC" } });
  }
}
/** The single projection calculation, shared by worker and reconciliation. */
export async function projectEffect(uid: string) {
  const job = await db.getRepository(Dispatch).findOneByOrFail({ uid });
  const e = await db
    .getRepository(Decision)
    .findOneByOrFail({ dive: job.dive, version: job.version });
  const a = await edition(e.snapshot.atlas);
  const cs = await db
    .getRepository(Correction)
    .findBy({ atlas: e.snapshot.atlas! });
  const summary = interpret(
    a,
    cs,
    e.snapshot.world,
    e.snapshot.trace,
    job.sequence,
  );
  await db.transaction(async (m) => {
    await m
      .createQueryBuilder()
      .insert()
      .into(Bulletin)
      .values({
        uid,
        dive: job.dive,
        version: job.version,
        sequence: job.sequence,
        kind: job.kind,
        summary,
      })
      .orIgnore()
      .execute();
    await m.update(Dispatch, uid, { done: true, sent: true });
  });
}
export const newJob = (id: string, rev: string, a: Atlas, channel: string) => ({
  id,
  atlas: rev,
  channel,
  status: "running",
  holder: "",
  token: 0,
  lease: 0,
  next: 0,
  units: unitCount(a),
  certificate: null,
  checkpoint: JSON.stringify({ explored: 0, excluded: 0, front: [] }),
});
