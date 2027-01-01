import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";
import {
  atlas as defaultAtlas,
  Atlas,
  cue,
  Entry,
  Frame,
  Policy,
  score,
  Seat,
  revision,
} from "./logic";
export class Login {
  @IsIn(["iris", "echo", "keeper"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsIn(["open", "choose", "publish"]) action!: string;
  /** Keeper concurrency reference: the journal version. */
  @IsOptional() @IsInt() @Min(0) version?: number;
  /** Guide concurrency reference: stable while the partner acts. */
  @IsOptional() @IsInt() @Min(1) @Max(3) beat?: number;
  @IsOptional() @Matches(/^[A-Z]$/) world?: string;
  @IsOptional() @IsIn(["silent", "iris", "echo"]) channel?: string;
  @IsOptional() @IsIn(["iris", "echo"]) seat?: Seat;
  @IsOptional() @IsIn([0, 1]) bit?: number;
  @IsOptional() @IsIn(["rehearsal", "official"]) mode?: string;
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) atlas?: string;
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) certificate?: string;
  /** Test mode only: a recorded ticket index instead of a live draw. */
  @IsOptional() @IsInt() @Min(0) testTicket?: number;
  @IsOptional() @Matches(/^[a-z0-9-]{1,40}$/) parent?: string;
}
const shape: Record<string, { needs: string[]; may: string[] }> = {
  open: {
    needs: ["version", "world", "channel"],
    may: ["mode", "atlas", "certificate", "testTicket", "parent"],
  },
  choose: { needs: ["beat", "seat", "bit"], may: [] },
  publish: { needs: ["version"], may: [] },
};
/** Action-specific payload rules. Returns the validated meaning as text. */
export function meaning(c: Command) {
  const s = shape[c.action],
    given = Object.entries(c)
      .filter(([k, v]) => v !== undefined && k !== "key" && k !== "action")
      .map(([k]) => k);
  for (const k of s.needs)
    if (!given.includes(k))
      throw new BadRequestException(`${c.action} needs ${k}`);
  for (const k of given)
    if (!s.needs.includes(k) && !s.may.includes(k))
      throw new BadRequestException(`${c.action} does not accept ${k}`);
  if (c.testTicket !== undefined && c.mode !== "official")
    throw new BadRequestException("testTicket needs an official dive");
  return JSON.stringify([
    c.action,
    ...given.sort().map((k) => [k, (c as any)[k]]),
  ]);
}
export type Draw = {
  method: "live" | "test";
  certificate: string;
  value: string;
  tickets: number;
  ticket: number;
  intervals: { entry: number; from: number; to: number }[];
  entry: number;
  entries: Entry[];
  policy: Policy;
  worldBoundFirst: string;
};
export type State = {
  phase: string;
  version: number;
  world: string;
  channel: string;
  trace: Frame[];
  pending: Partial<Frame>;
  mode?: string;
  atlas?: string;
  parent?: string;
  draw?: Draw;
};
export function opening(): State {
  return {
    phase: "Asleep",
    version: 0,
    world: "",
    channel: "silent",
    trace: [],
    pending: {},
  };
}
/** Half-open ticket intervals in entry order; the draw picks one integer. */
export function allocate(entries: Entry[]) {
  let from = 0;
  return entries.map((e, entry) => {
    const row = { entry, from, to: from + e.weight };
    from = row.to;
    return row;
  });
}
export function makeDraw(
  certificate: string,
  body: { value: string | null; entries: Entry[] },
  world: string,
  pick: (n: number) => number,
  testTicket?: number,
): Draw {
  const entries = body.entries.map(({ weight, policy }) => ({
      weight,
      policy,
    })),
    intervals = allocate(entries),
    n = intervals.at(-1)?.to ?? 0;
  if (!n) throw new ConflictException("No safe lottery exists");
  if (testTicket !== undefined && testTicket >= n)
    throw new BadRequestException("Ticket is outside the range");
  const ticket = testTicket ?? pick(n),
    entry = intervals.find((i) => i.from <= ticket && ticket < i.to)!.entry;
  return {
    method: testTicket === undefined ? "live" : "test",
    certificate,
    value: body.value!,
    tickets: n,
    ticket,
    intervals,
    entry,
    entries,
    policy: entries[entry].policy,
    worldBoundFirst: world,
  };
}
export function decide(
  before: State,
  c: Partial<Command> & { action: string },
  actor: string,
  a: Atlas = defaultAtlas,
  draw?: Draw,
) {
  if (actor !== (c.action === "choose" ? c.seat : "keeper"))
    throw new ForbiddenException("This seat cannot perform that action");
  const s = structuredClone(before);
  if (c.version !== undefined && c.version !== before.version)
    throw new ConflictException("Snapshot changed");
  if (c.action === "open") {
    if (s.phase !== "Asleep") throw new ConflictException("Dive already open");
    if (!a.worlds.some((w) => w.id === c.world))
      throw new BadRequestException("Unknown world");
    s.world = c.world!;
    s.channel = c.channel ?? "silent";
    s.mode = c.mode ?? "rehearsal";
    s.atlas = revision(a);
    if (c.parent) s.parent = c.parent;
    if (draw) s.draw = draw;
    s.phase = "Dreaming";
  } else if (c.action === "choose") {
    // Messages depend only on facts this seat may already know.
    if (s.phase !== "Dreaming") throw new ConflictException("No open beat");
    if (c.beat !== undefined && c.beat !== s.trace.length + 1)
      throw new ConflictException("That beat is not open");
    if (!c.seat || (c.bit !== 0 && c.bit !== 1))
      throw new BadRequestException("A seat and a bit are required");
    if (s.pending[c.seat] !== undefined)
      throw new ConflictException("Your choice for this beat is sealed");
    if (s.draw) {
      const w = a.worlds.find((x) => x.id === s.world)!;
      if (s.draw.policy[cue(w, c.seat, s.trace, s.channel, a).key] !== c.bit)
        throw new ConflictException("Choice differs from your instruction");
    }
    s.pending[c.seat] = c.bit;
    if (s.pending.iris !== undefined && s.pending.echo !== undefined) {
      s.trace.push({ iris: s.pending.iris, echo: s.pending.echo });
      s.pending = {};
      if (s.trace.length === a.weights.length) s.phase = "Awake";
    }
  } else if (c.action === "publish" && s.phase === "Awake")
    s.phase = "Published";
  else throw new ConflictException("Unavailable decision");
  s.version++;
  return s;
}
export function privateView(s: State, seat: Seat, a: Atlas = defaultAtlas) {
  const w = a.worlds.find((x) => x.id === s.world);
  if (!w) return { phase: "Asleep", title: a.title };
  const awake = s.trace.length === a.weights.length,
    signal = cue(w, seat, s.trace, s.channel, a),
    base = {
      phase: awake ? "Awake" : "Dreaming",
      channel: s.channel,
      mode: s.mode ?? "rehearsal",
      atlas: s.atlas,
      title: a.title,
      beat: s.trace.length + 1,
      beats: a.weights.length,
      submitted: s.pending[seat] !== undefined,
      ownPending: s.pending[seat] ?? null,
      signal,
    };
  if (!s.draw) return base;
  const table = Object.fromEntries(
    Object.entries(s.draw.policy).filter(([k]) => k.startsWith(seat + "/")),
  );
  return {
    ...base,
    table,
    instruction: awake ? null : { key: signal.key, bit: table[signal.key] },
  };
}
/** Guides never receive the journal version: it moves when the partner acts. */
export function project(s: State, actor: string, a: Atlas = defaultAtlas) {
  if (actor !== "keeper" && s.phase !== "Published")
    return privateView(s, actor as Seat, a);
  const w = a.worlds.find((x) => x.id === s.world);
  if (!w) return { phase: s.phase, version: s.version, title: a.title };
  const result = score(w, s.trace, a);
  return {
    ...s,
    title: a.title,
    place: w.place,
    beats: a.weights.length,
    weights: a.weights,
    result,
    streams: { iris: w.iris, echo: w.echo, link: w.link },
    histories: s.trace.map((_, t) => ({
      iris: cue(w, "iris", s.trace.slice(0, t), s.channel, a).key,
      echo: cue(w, "echo", s.trace.slice(0, t), s.channel, a).key,
    })),
    ...(s.phase === "Published"
      ? {
          verification: {
            followedPolicy: s.draw
              ? s.trace.every((f, t) =>
                  (["iris", "echo"] as Seat[]).every(
                    (x) =>
                      s.draw!.policy[
                        cue(w, x, s.trace.slice(0, t), s.channel, a).key
                      ] === f[x],
                  ),
                )
              : null,
            intact: !result.broken,
          },
        }
      : {}),
  };
}
/** State as it stood when a beat opened, used to reproduce a private view. */
export function atBeat(s: State, beat: number): State {
  if (!Number.isInteger(beat) || beat < 1 || beat > s.trace.length + 1)
    throw new BadRequestException("Unknown beat");
  return beat === s.trace.length + 1
    ? s
    : {
        ...s,
        phase: "Dreaming",
        trace: s.trace.slice(0, beat - 1),
        pending: {},
      };
}
export function receipt(s: State, c: Command, actor: string, dive: string) {
  // A guide's receipt is identical whether it arrived first or second.
  return actor === "keeper"
    ? {
        accepted: true,
        dive,
        key: c.key,
        action: c.action,
        version: s.version,
        phase: s.phase,
      }
    : {
        accepted: true,
        dive,
        key: c.key,
        action: c.action,
        seat: c.seat,
        beat: c.beat,
        bit: c.bit,
        state: "sealed",
      };
}
