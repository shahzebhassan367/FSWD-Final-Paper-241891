import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import {
  IsInt,
  IsString,
  IsIn,
  Matches,
  IsOptional,
  Length,
  Min,
} from "class-validator";
import { atlas, Seat, Frame, score, cue } from "./logic";
export class Login {
  @IsIn(["iris", "echo", "keeper"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}
export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsInt() @Min(0) version!: number;
  @IsIn(["open", "choose", "publish"]) action!: string;
  @IsOptional() @IsString() world?: string;
  @IsOptional() @IsIn(["silent", "iris", "echo"]) channel?: string;
  @IsOptional() @IsIn(["iris", "echo"]) seat?: Seat;
  @IsOptional() @IsIn([0, 1]) bit?: number;
}
export type State = {
  phase: string;
  version: number;
  world: string;
  channel: string;
  trace: Frame[];
  pending: Partial<Frame>;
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
export function decide(before: State, c: Command, actor: string) {
  if (actor !== (c.action === "choose" ? c.seat : "keeper"))
    throw new ForbiddenException();
  if (c.version !== before.version)
    throw new ConflictException("Snapshot changed");
  const s = structuredClone(before);
  if (c.action === "open" && s.phase === "Asleep") {
    if (!atlas.worlds.some((w) => w.id === c.world))
      throw new BadRequestException("Unknown world");
    s.world = c.world!;
    s.channel = c.channel ?? "silent";
    s.phase = "Dreaming";
  } else if (s.phase === "Dreaming" && c.action === "choose") {
    if (!c.seat || c.bit === undefined || s.pending[c.seat] !== undefined)
      throw new ConflictException("Seat unavailable");
    s.pending[c.seat] = c.bit;
    if (s.pending.iris !== undefined && s.pending.echo !== undefined) {
      s.trace.push(s.pending as Frame);
      s.pending = {};
      if (s.trace.length === atlas.weights.length) s.phase = "Awake";
    }
  } else if (c.action === "publish" && s.phase === "Awake")
    s.phase = "Published";
  else throw new ConflictException("Unavailable decision");
  s.version++;
  return s;
}
export function view(s: State) {
  return { ...s, title: atlas.title };
}
export function project(s: State, actor: string) {
  const w = atlas.worlds.find((x) => x.id === s.world);
  if (!w) return { phase: s.phase, version: s.version, title: atlas.title };
  if (actor === "keeper" || s.phase === "Published")
    return { ...view(s), result: score(w, s.trace) };
  const seat = actor as Seat;
  return {
    version: s.version,
    phase: s.phase,
    channel: s.channel,
    title: atlas.title,
    beat: s.trace.length + 1,
    submitted: s.pending[seat] !== undefined,
    signal: cue(w, seat, s.trace, s.channel),
  };
}
