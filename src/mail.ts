import { Column, Entity, PrimaryColumn } from "typeorm";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";
import { Transform } from "class-transformer";
export class Note {
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/) tag!: string;
  @IsInt() @Min(1) @Max(3) beat!: number;
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @Length(1, 90)
  text!: string;
  @IsIn(["add", "remove"]) op!: string;
  @IsArray()
  @ArrayMaxSize(256)
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/, { each: true })
  seen!: string[];
}
@Entity()
export class MarginNote {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() actor!: string;
  @Column("simple-json") payload!: Note;
}
/** Transactional outbox. One row per dive version and interpretation. */
@Entity()
export class Dispatch {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() version!: number;
  @Column({ default: 0 }) sequence!: number;
  @Column({ default: "score" }) kind!: string;
  @Column({ default: false }) sent!: boolean;
  @Column({ default: false }) done!: boolean;
  @Column({ default: "" }) trace!: string;
  @Column({ default: 0, type: "float" }) created!: number;
}
@Entity()
export class Bulletin {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() version!: number;
  @Column({ default: 0 }) sequence!: number;
  @Column({ default: "score" }) kind!: string;
  @Column("simple-json") summary!: object;
}
@Entity()
export class Quarantine {
  @PrimaryColumn() uid!: string;
  @Column() reason!: string;
}
export const effectId = (
  dive: string,
  version: number,
  sequence: number,
  kind = "score",
) => [dive, version, sequence, kind].join(":");
export type Operation = Pick<Note, "tag" | "beat" | "text" | "op" | "seen"> & {
  author: string;
};
/** Observed-remove set: union of adds minus union of removed tags. */
export function visible(ops: Operation[]) {
  const adds = new Map<string, Operation>(
      ops.filter((o) => o.op === "add").map((o) => [o.tag, o]),
    ),
    gone = new Set<string>();
  for (const r of ops)
    if (r.op === "remove")
      for (const t of r.seen) {
        const add = adds.get(t);
        // a removal only names tags of the same annotation
        if (add && add.beat === r.beat && add.text === r.text) gone.add(t);
      }
  const out = new Map<
    string,
    { beat: number; text: string; tags: string[]; authors: string[] }
  >();
  for (const o of [...adds.values()].sort((x, y) => (x.tag < y.tag ? -1 : 1))) {
    if (gone.has(o.tag)) continue;
    const id = JSON.stringify([o.beat, o.text]);
    const row = out.get(id) ?? {
      beat: o.beat,
      text: o.text,
      tags: [],
      authors: [],
    };
    row.tags.push(o.tag);
    if (!row.authors.includes(o.author)) row.authors.push(o.author);
    out.set(id, row);
  }
  return [...out.values()].sort(
    (x, y) =>
      x.beat - y.beat || (x.text < y.text ? -1 : x.text > y.text ? 1 : 0),
  );
}
/** Contiguous prefix of completed versions; later gaps are never exposed. */
export function contiguous(
  versions: number,
  jobs: { version: number }[],
  done: { version: number; summary: object }[],
) {
  const rows = [];
  for (let v = 1; v <= versions; v++) {
    const hit = done.find((d) => d.version === v);
    if (hit) rows.push({ version: v, summary: hit.summary });
    else
      return {
        rows,
        next: {
          version: v,
          state: jobs.some((j) => j.version === v) ? "calculating" : "missing",
        },
      };
  }
  return { rows, next: null };
}
