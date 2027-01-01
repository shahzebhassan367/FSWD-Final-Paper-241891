import "reflect-metadata";
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  ConflictException,
  Controller,
  ExceptionFilter,
  ExecutionContext,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Sse,
  UnauthorizedException,
  UseGuards,
  ValidationPipe,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { NextFunction, Request, Response, static as files } from "express";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, Gauge, Histogram, register } from "prom-client";
import { Observable } from "rxjs";
import {
  addEdition,
  CertificateRow,
  db,
  edition,
  Edition,
  init,
  Job,
  Ledger,
  newJob,
  saveCertificate,
  Sitting,
  url,
} from "./store";
import { atBeat, Command, Login, privateView, project } from "./dive";
import {
  atlas,
  AtlasError,
  channels,
  correctedAtlas,
  Entry,
  evaluate,
  informationMap,
  interpret,
  isTile,
  keeper,
  localViolation,
  mix,
  Policy,
  revision,
  Seat,
  sha,
} from "./logic";
import {
  Bulletin,
  contiguous,
  Dispatch,
  MarginNote,
  Note,
  visible,
} from "./mail";
import { analyse } from "./analysis";
import { traced } from "./telemetry";
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (url && (process.env.JWT_SECRET ?? "").length < 32)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["iris", "echo", "keeper"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (url && !pass) throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "lucid", audience: "console" };
const ACCESS = Number(process.env.ACCESS_SECONDS || 300);
const SITTING_MS = 8 * 3600_000;
const node = process.env.NODE_NAME || hostname();
const latency = new Histogram({
  name: "lucid_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();
const gauge = (name: string, help: string, sql: string) =>
  new Gauge({
    name,
    help,
    async collect() {
      if (url)
        this.set(Number((await db.query(sql).catch(() => [{ n: NaN }]))[0].n));
    },
  });
const now = "extract(epoch from now())*1000";
gauge(
  "lucid_stream_backlog",
  "Effects not yet durable",
  "SELECT count(*) n FROM dispatch WHERE NOT done",
);
gauge(
  "lucid_oldest_pending_seconds",
  "Age of oldest unfinished effect",
  `SELECT coalesce((${now}-min(created))/1000,0) n FROM dispatch WHERE NOT done`,
);
gauge(
  "lucid_stalled_pairs",
  "Half pairs waiting over a minute",
  `SELECT count(*) n FROM dive WHERE waiting>0 AND waiting<${now}-60000`,
);
gauge(
  "lucid_interpretation_lag",
  "Unfinished corrected interpretations",
  "SELECT count(*) n FROM dispatch WHERE NOT done AND sequence>0",
);
gauge(
  "lucid_awake_unpublished",
  "Finished dives awaiting publication",
  "SELECT count(*) n FROM dive WHERE phase='Awake'",
);

type Authed = Request & { actor: string; sitting: string; until: number };
async function authenticate(req: Authed) {
  try {
    const p = jwt.verify(
      (req.headers.authorization || "").replace(/^Bearer /, ""),
      secret,
      { ...auth, algorithms: ["HS256"] },
    ) as jwt.JwtPayload;
    req.actor = p.sub!;
    req.sitting = p.sid;
    req.until = p.exp! * 1000;
  } catch {
    throw new UnauthorizedException("Session expired");
  }
  // Shared revocation: every replica consults PostgreSQL.
  const s = await db.getRepository(Sitting).findOneBy({ id: req.sitting });
  if (!s || s.revoked) throw new UnauthorizedException("Session closed");
}
@Injectable()
class Session {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    await authenticate(req);
    const id = req.params.id;
    if (
      id &&
      req.path.startsWith("/api/dive/") &&
      !/^[a-z0-9-]{1,40}$/.test(id)
    )
      throw new BadRequestException("Invalid dive");
    return true;
  }
}
@Injectable()
class KeeperOnly {
  canActivate(c: ExecutionContext) {
    if (c.switchToHttp().getRequest().actor !== "keeper")
      throw new ForbiddenException("Keeper only");
    return true;
  }
}
@Catch(AtlasError)
class AtlasFilter implements ExceptionFilter {
  catch(e: AtlasError, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse()
      .status(400)
      .json({ statusCode: 400, message: e.message, error: "Bad Request" });
  }
}
class Refresh {
  @IsString() @Length(20, 200) refresh!: string;
}
class Analysis {
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) atlas?: string;
  @IsIn(channels) channel!: string;
  @IsOptional() @IsBoolean() amended?: boolean;
}
class CheckBody {
  @IsIn(channels) channel!: string;
  @IsObject() policy!: Policy;
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) atlas?: string;
}
class MixBody {
  @IsIn(channels) channel!: string;
  @IsArray() entries!: Entry[];
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) atlas?: string;
}
class CorrectionBody {
  @Matches(/^[A-Z]$/) world!: string;
  @IsInt() @Min(1) @Max(3) first!: number;
  @IsInt() @Min(2) @Max(4) end!: number;
  @IsArray() tiles!: string[];
  @IsString() @Length(1, 200) reason!: string;
}
class AtlasBody {
  @IsString() @Length(2, 16384) source!: string;
}
const channelOf = (c: string) => {
  if (!channels.includes(c)) throw new BadRequestException("Unknown channel");
  return c;
};
const count = (v: string | undefined, fallback?: number) => {
  if (v === undefined) return fallback;
  if (!/^\d{1,6}$/.test(v))
    throw new BadRequestException("Expected a whole number");
  return Number(v);
};
const grant = (role: string, sid: string, refresh: string) => ({
  role,
  refresh,
  expiresIn: ACCESS,
  token: jwt.sign({ sid }, secret, {
    ...auth,
    subject: role,
    expiresIn: ACCESS,
  }),
});
@Controller()
class Public {
  @Get("health") health() {
    return { ok: true, node };
  }
  @Get("ready") async ready() {
    await db.query("SELECT 1");
    return { ready: true, node };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException("Invalid credentials");
    const id = randomUUID(),
      refresh = id + "." + randomBytes(32).toString("hex");
    await db.getRepository(Sitting).insert({
      id,
      role: input.name,
      refresh: sha(refresh),
      expires: Date.now() + SITTING_MS,
      revoked: false,
    });
    return grant(input.name, id, refresh);
  }
  @Post("refresh") async refresh(@Body() { refresh }: Refresh) {
    const s = await db
      .getRepository(Sitting)
      .findOneBy({ id: refresh.split(".")[0] });
    if (!s || s.revoked || s.expires < Date.now() || s.refresh !== sha(refresh))
      throw new UnauthorizedException("Sign in again");
    return grant(s.role, s.id, refresh);
  }
  @Post("logout") @UseGuards(Session) @HttpCode(200) async logout(
    @Req() req: Authed,
  ) {
    await db.getRepository(Sitting).update(req.sitting, { revoked: true });
    return { closed: true };
  }
}
@Controller("api")
@UseGuards(Session)
class AtlasApi {
  constructor(private readonly ledger: Ledger) {}
  @Get("atlas") atlas() {
    return { ...atlas, revision: revision(atlas) };
  }
  @Get("atlases") list() {
    return db
      .getRepository(Edition)
      .find({ select: { id: true, title: true }, order: { title: "ASC" } });
  }
  @Post("atlases") @UseGuards(KeeperOnly) async add(@Body() b: AtlasBody) {
    return { id: await addEdition(b.source) };
  }
  @Get("atlases/:rev") async one(@Param("rev") rev: string) {
    const row = await db.getRepository(Edition).findOneBy({ id: rev });
    if (!row) throw new NotFoundException("Unknown atlas revision");
    return {
      ...JSON.parse(row.canonical),
      revision: rev,
      canonical: row.canonical,
      originalBase64: row.original,
    };
  }
  @Get("atlases/:rev/keeper") @UseGuards(KeeperOnly) async keeper(
    @Param("rev") rev: string,
    @Query("channel") c = "silent",
  ) {
    const a = await edition(rev),
      k = keeper(a);
    return { ...k, violation: localViolation(k.rows, channelOf(c), a) };
  }
  @Get("atlases/:rev/search") async search(
    @Param("rev") rev: string,
    @Query("channel") c = "silent",
    @Query("sequence") s?: string,
  ) {
    const a = correctedAtlas(
      await edition(rev),
      await this.ledger.corrections(rev),
      count(s, 0)!,
    );
    const r = await analyse({
      kind: "search",
      atlas: a,
      channel: channelOf(c),
    });
    const best = r.leaders[0]?.policy;
    return {
      ...r,
      maps: best
        ? a.weights.map((_, i) => informationMap(best, c, i + 1, a))
        : [],
    };
  }
  @Get("atlases/:rev/corrections") @UseGuards(KeeperOnly) corrections(
    @Param("rev") rev: string,
  ) {
    return this.ledger.corrections(rev);
  }
  @Post("atlases/:rev/corrections") @UseGuards(KeeperOnly) correct(
    @Param("rev") rev: string,
    @Body() b: CorrectionBody,
    @Req() req: Authed,
  ) {
    if (!b.tiles.every(isTile))
      throw new BadRequestException("Tiles need four characters from + - X");
    return this.ledger.correct(rev, b, req.actor);
  }
  @Get("certificates") certificates() {
    return db.getRepository(CertificateRow).find();
  }
  @Post("certificates") @UseGuards(KeeperOnly) async certify(
    @Body() b: Analysis,
  ) {
    const a = await edition(b.atlas);
    const body = await analyse({
      kind: "certify",
      atlas: a,
      channel: b.channel,
      amended: !!b.amended,
    });
    return { id: await saveCertificate(body), body };
  }
  @Get("jobs/:job") @UseGuards(KeeperOnly) async job(@Param("job") id: string) {
    const j = await db.getRepository(Job).findOneBy({ id });
    if (!j) throw new NotFoundException();
    return {
      ...j,
      checkpoint: undefined,
      vectors: JSON.parse(j.checkpoint).front.length,
    };
  }
  @Post("jobs") @UseGuards(KeeperOnly) async start(@Body() b: Analysis) {
    if (!url)
      throw new ConflictException("Resumable jobs need the PostgreSQL profile");
    if (b.amended)
      throw new BadRequestException("Jobs cover the original link states");
    if ((await db.getRepository(Job).countBy({ status: "running" })) >= 40)
      throw new ConflictException("The job queue is full");
    const a = await edition(b.atlas),
      id = randomUUID();
    await db.getRepository(Job).insert(newJob(id, revision(a), a, b.channel));
    return { id, status: "running" };
  }
  @Post("jobs/:job/:verb") @UseGuards(KeeperOnly) async steer(
    @Param("job") id: string,
    @Param("verb") verb: string,
  ) {
    const to = {
      pause: ["running", "paused"],
      resume: ["paused", "running"],
      cancel: ["*", "cancelled"],
    }[verb];
    if (!to) throw new BadRequestException("Use pause, resume or cancel");
    // Advancing the token fences whichever worker still holds the lease.
    const [, n] = await db.query(
      "UPDATE job SET status=$1, lease=0, token=token+1 WHERE id=$2 AND (status=$3 OR ($3='*' AND status IN ('running','paused')))",
      [to[1], id, to[0]],
    );
    if (!n)
      throw new ConflictException("The job is not in a state that allows this");
    return this.job(id);
  }
}
@Controller("api/dive/:id")
@UseGuards(Session)
class DiveApi {
  constructor(private readonly ledger: Ledger) {}
  private async published(id: string) {
    const s = await this.ledger.read(id);
    if (s.phase !== "Published")
      throw new ForbiddenException("Available after publication");
    return { s, a: await edition(s.atlas) };
  }
  private async view(id: string, actor: string, at?: number, beat?: number) {
    const live = await this.ledger.read(id);
    const a = await edition(live.atlas);
    if (beat !== undefined) {
      // Reproduce an original private projection, even after publication.
      if (actor === "keeper")
        throw new BadRequestException("The keeper selects a version with at");
      return privateView(atBeat(live, beat), actor as Seat, a);
    }
    if (at === undefined) return project(live, actor, a);
    if (actor !== "keeper" && live.phase !== "Published")
      throw new ForbiddenException("Select a beat instead of a version");
    const s = await this.ledger.read(id, at);
    return project(s, live.phase === "Published" ? "keeper" : actor, a);
  }
  @Get() state(
    @Param("id") id: string,
    @Req() req: Authed,
    @Query("at") at?: string,
    @Query("beat") beat?: string,
  ) {
    return this.view(id, req.actor, count(at), count(beat));
  }
  @Post() @HttpCode(200) command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Authed,
  ) {
    return this.ledger.apply(id, c, req.actor);
  }
  @Get("receipt/:key") async receipt(
    @Param("id") id: string,
    @Param("key") key: string,
    @Req() req: Authed,
  ) {
    const e = (await this.ledger.events(id)).find(
      (x) => x.actor === req.actor && x.key === key,
    );
    return e
      ? { state: "received", receipt: e.receipt }
      : { state: "never-received" };
  }
  @Get("plan") async plan(
    @Param("id") id: string,
    @Query("channel") c = "silent",
  ) {
    void id;
    return analyse({ kind: "search", atlas, channel: channelOf(c) });
  }
  @Post("check") @HttpCode(200) async check(@Body() b: CheckBody) {
    return evaluate(b.policy, b.channel, await edition(b.atlas));
  }
  @Post("mix") @HttpCode(200) async mixture(@Body() b: MixBody) {
    if (b.entries.length > 64)
      throw new BadRequestException("Too many entries");
    return mix(b.entries, b.channel, await edition(b.atlas));
  }
  @Get("events") async events(@Param("id") id: string, @Req() req: Authed) {
    if (req.actor !== "keeper") await this.published(id);
    return this.ledger.events(id);
  }
  @Get("bulletins") async bulletins(
    @Param("id") id: string,
    @Req() req: Authed,
    @Query("sequence") q?: string,
  ) {
    if (req.actor !== "keeper") await this.published(id);
    const sequence = count(q, 0)!,
      where = { dive: id, sequence, kind: "score" };
    const { version } = await this.ledger.read(id);
    return {
      sequence,
      ...contiguous(
        version,
        await db.getRepository(Dispatch).findBy(where),
        await db.getRepository(Bulletin).findBy(where),
      ),
    };
  }
  @Get("interpretation") async interpretation(
    @Param("id") id: string,
    @Query("sequence") q?: string,
  ) {
    const { s, a } = await this.published(id),
      cs = await this.ledger.corrections(s.atlas!);
    const sequence = count(q, cs.length)!;
    if (sequence > cs.length)
      throw new BadRequestException("Unknown archive sequence");
    return {
      dive: id,
      world: s.world,
      latest: cs.length,
      original: interpret(a, [], s.world, s.trace, 0),
      reinterpretation: interpret(a, cs, s.world, s.trace, sequence),
      corrections: cs.filter((c) => c.world === s.world),
    };
  }
  @Get("evidence") async evidence(
    @Param("id") id: string,
    @Query("beat") b?: string,
    @Query("sequence") q?: string,
  ) {
    const { s, a } = await this.published(id),
      cs = await this.ledger.corrections(s.atlas!);
    const beat = count(b, 1)!,
      sequence = count(q, 0)!;
    if (beat < 1 || beat > s.trace.length || sequence > cs.length)
      throw new BadRequestException("Unknown beat or sequence");
    const r = interpret(a, cs, s.world, s.trace, sequence).log[beat - 1];
    return {
      dive: id,
      beat,
      sequence,
      pair: r.pair,
      effectiveTile: r.effectiveTile,
      source: r.source,
      cumulative: r.total,
      fractured: r.broken,
      reason: r.reason,
    };
  }
  @Get("notes") async notes(@Param("id") id: string) {
    await this.published(id);
    const rows = await db
      .getRepository(MarginNote)
      .find({ where: { dive: id }, order: { uid: "ASC" } });
    const ops = rows.map((r) => ({ ...r.payload, author: r.actor }));
    return { operations: ops, visible: visible(ops) };
  }
  @Post("notes") @HttpCode(200) async write(
    @Param("id") id: string,
    @Body() note: Note,
    @Req() req: Authed,
  ) {
    const { s } = await this.published(id);
    if (note.beat > s.trace.length)
      throw new BadRequestException("Unknown beat");
    const uid = id + ":" + note.tag,
      repo = db.getRepository(MarginNote);
    await repo
      .createQueryBuilder()
      .insert()
      .values({ uid, dive: id, actor: req.actor, payload: note })
      .orIgnore()
      .execute();
    const kept = await repo.findOneByOrFail({ uid });
    if (
      kept.actor !== req.actor ||
      JSON.stringify(kept.payload) !== JSON.stringify({ ...note })
    )
      throw new ConflictException("Note tag in use");
    return this.notes(id);
  }
  /**
   * Live projection. Every frame is a complete permitted view, so a lagging
   * reader jumps to the newest one. A guide's cursor contains only its own facts.
   */
  @Sse("feed") feed(
    @Param("id") id: string,
    @Req() req: Authed,
    @Query("after") after = "",
  ) {
    return new Observable<{ id: string; data: object }>((out) => {
      let cursor = String(req.headers["last-event-id"] ?? after),
        stop = false;
      const tick = async () => {
        if (stop) return;
        try {
          if (Date.now() > req.until) throw new UnauthorizedException();
          await authenticate(req);
          const v = (await this.view(id, req.actor)) as any;
          const next =
            v.version === undefined
              ? `${v.phase}.${v.beat ?? 0}.${v.submitted ? 1 : 0}`
              : `v${v.version}`;
          if (next !== cursor) out.next({ id: (cursor = next), data: v });
          setTimeout(tick, 700);
        } catch {
          out.complete();
        }
      };
      void tick();
      return () => {
        stop = true;
      };
    });
  }
}
@Module({
  controllers: [Public, AtlasApi, DiveApi],
  providers: [Session, KeeperOnly, Ledger],
})
class App {}
async function main() {
  await init();
  const app = await NestFactory.create<NestExpressApplication>(App, {
    logger: ["error", "warn"],
  });
  app.useBodyParser("json", { limit: "64kb" });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new AtlasFilter());
  app.use((req: Request, res: Response, next: NextFunction) => {
    const stop = latency.startTimer(),
      request = randomUUID();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", node);
    void traced(
      "http",
      { "http.method": req.method },
      (span) =>
        new Promise<void>((done) => {
          res.on("close", () => {
            span.setAttribute("http.status", res.statusCode);
            const seconds = stop({
              method: req.method,
              status: String(res.statusCode),
            });
            if (process.env.ACCESS_LOG !== "off")
              console.log(
                JSON.stringify({
                  request,
                  trace: span.spanContext().traceId,
                  node,
                  method: req.method,
                  status: res.statusCode,
                  seconds,
                }),
              );
            done();
          });
          next();
        }),
    );
  });
  app.use(files("public"));
  app.use((req: Request, res: Response, next: NextFunction) =>
    req.method === "GET" &&
    /^\/(atlas|theatre|lab|certificates|archive)?$/.test(req.path)
      ? res.sendFile("index.html", { root: "public" })
      : next(),
  );
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();
