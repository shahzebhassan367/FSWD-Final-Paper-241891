import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  Header,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { init, db, Ledger } from "./store";
import { Command, Login, project } from "./dive";
import { atlas, search, evaluate, mix, Policy } from "./logic";
import { ForbiddenException } from "@nestjs/common";
import { MarginNote, Note, visible, Bulletin } from "./mail";
import { Sse, ConflictException } from "@nestjs/common";
import { timer, concatMap, from } from "rxjs";
const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");
const credentials = new Map(
  ["iris", "echo", "keeper"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);
const auth = { issuer: "lucid", audience: "console" };
const latency = new Histogram({
  name: "lucid_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();
@Injectable()
class Session {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      );
      req.actor = payload.sub;
    } catch {
      throw new UnauthorizedException();
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid dive");
    return true;
  }
}
@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node: hostname() };
  }
  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }
  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException();
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        expiresIn: "45m",
      }),
    };
  }
}
@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}
  @Get("atlas") atlas() {
    return atlas;
  }
  @Get("dive/:id/plan") plan(@Query("channel") channel = "silent") {
    if (!["silent", "iris", "echo"].includes(channel))
      throw new BadRequestException("Unknown channel");
    return search(channel);
  }
  @Post("dive/:id/check") check(
    @Body() input: { channel: string; policy: Policy },
  ) {
    return evaluate(input.policy, input.channel);
  }
  @Post("dive/:id/mix") mixture(
    @Body()
    input: {
      channel: string;
      entries: { weight: number; policy: Policy }[];
    },
  ) {
    return mix(input.entries, input.channel);
  }
  @Get("dive/:id/bulletins") bulletins(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
  ) {
    if (req.actor !== "keeper") throw new ForbiddenException();
    return db
      .getRepository(Bulletin)
      .find({ where: { dive: id }, order: { version: "ASC" } });
  }
  @Get("dive/:id/notes") async notes(@Param("id") id: string) {
    const rows = await db
      .getRepository(MarginNote)
      .find({ where: { dive: id }, order: { uid: "ASC" } });
    return { rows, visible: visible(rows.map((r) => r.payload)) };
  }
  @Post("dive/:id/notes") async write(
    @Param("id") id: string,
    @Body() note: Note,
    @Req() req: Request & { actor: string },
  ) {
    const repo = db.getRepository(MarginNote),
      uid = id + ":" + note.tag;
    const prev = await repo.findOneBy({ uid });
    if (
      prev &&
      (prev.actor !== req.actor ||
        JSON.stringify(prev.payload) !== JSON.stringify(note))
    )
      throw new ConflictException("Note tag in use");
    if (!prev)
      await repo.insert({ uid, actor: req.actor, dive: id, payload: note });
    return this.notes(id);
  }
  @Sse("dive/:id/feed") feed(
    @Param("id") id: string,
    @Query("after") after = "0",
  ) {
    let cursor = Number(after);
    return timer(0, 1500).pipe(
      concatMap(() => this.ledger.events(id)),
      concatMap((rows) =>
        from(
          rows
            .filter((e) => e.version > cursor)
            .map((e) => {
              cursor = e.version;
              return {
                id: String(cursor),
                data: { version: cursor, action: e.command.action },
              };
            }),
        ),
      ),
    );
  }
  @Get("dive/:id") async state(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
    @Query("at") at?: string,
  ) {
    return project(
      await this.ledger.read(id, at === undefined ? undefined : Number(at)),
      req.actor,
    );
  }
  @Get("dive/:id/events") async events(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
  ) {
    if (
      req.actor !== "keeper" &&
      (await this.ledger.read(id)).phase !== "Published"
    )
      throw new ForbiddenException();
    return this.ledger.events(id);
  }
  @Post("dive/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Request & { actor: string },
  ) {
    return this.ledger
      .apply(id, c, req.actor)
      .then((s) => project(s, req.actor));
  }
}
@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
class App {}
async function main() {
  await init();
  const app = await NestFactory.create(App);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    const request = randomUUID(),
      stop = latency.startTimer();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", hostname());
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      console.log(
        JSON.stringify({
          request,
          node: hostname(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
        }),
      );
    });
    next();
  });
  app.use(files("public"));
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}
void main();
