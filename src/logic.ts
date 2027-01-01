import { readFileSync } from "node:fs";
import { BadRequestException } from "@nestjs/common";
export type Seat = "iris" | "echo";
export type World = {
  id: string;
  place: string;
  iris: string;
  echo: string;
  link: string;
  tiles: string[];
};
export type Frame = { iris: number; echo: number };
export type Policy = Record<string, number>;
export const atlas: {
  title: string;
  weights: number[];
  sendAfter: number;
  worlds: World[];
} = JSON.parse(
  readFileSync(process.env.ATLAS_FILE || "data/lantern.json", "utf8"),
);
export const seats: Seat[] = ["iris", "echo"];
export function cue(w: World, seat: Seat, trace: Frame[], channel: string) {
  const t = trace.length;
  const received =
    channel !== "silent" && channel !== seat && t >= atlas.sendAfter;
  const message = received
    ? w.link === "lost"
      ? "?"
      : String(trace[atlas.sendAfter - 1][channel as Seat])
    : "_";
  const prefix = w[seat].slice(0, t + 1);
  const own = trace.map((a) => a[seat]).join("");
  return { prefix, own, message, key: [seat, prefix, own, message].join("/") };
}
export function score(w: World, trace: Frame[]) {
  let total = 0,
    lastMiss = false,
    broken = false;
  const log = trace.map(({ iris, echo }, i) => {
    const tile = w.tiles[i][iris * 2 + echo];
    broken = broken || tile === "X" || (tile === "-" && lastMiss);
    lastMiss = tile === "-";
    const points = tile === "+" ? atlas.weights[i] : 0;
    total += points;
    return { beat: i + 1, tile, points, total, broken };
  });
  return { total, broken, log };
}
export function play(w: World, p: Policy, channel: string) {
  const trace: Frame[] = [],
    keys: string[] = [];
  for (let t = 0; t < atlas.weights.length; t++) {
    const f = { iris: 0, echo: 0 };
    for (const seat of seats) {
      const k = cue(w, seat, trace, channel).key;
      keys.push(k);
      if (p[k] !== 0 && p[k] !== 1)
        return { need: k, trace, keys, ...score(w, trace) };
      f[seat] = p[k];
    }
    trace.push(f);
  }
  return { need: null, trace, keys, ...score(w, trace) };
}
export function evaluate(p: Policy, channel: string) {
  const rows = atlas.worlds.map((w) => ({
    world: w.id,
    ...play(w, p, channel),
  }));
  const pay = rows.map((r) => r.total);
  return {
    rows,
    pay,
    safe: rows.every((r) => !r.broken && !r.need),
    floor: Math.min(...pay),
    sum: pay.reduce((x, y) => x + y, 0),
  };
}
export function search(channel: string) {
  const table: Policy = {},
    front = new Map<string, Policy>();
  let explored = 0;
  function branch() {
    explored++;
    for (const w of atlas.worlds) {
      const r = play(w, table, channel);
      if (r.broken) return;
      if (r.need) {
        for (const v of [0, 1]) {
          table[r.need] = v;
          branch();
        }
        delete table[r.need];
        return;
      }
    }
    const result = evaluate(table, channel);
    const id = result.pay
      .slice()
      .sort((a, b) => a - b)
      .join(",");
    if (!front.has(id)) front.set(id, { ...table });
  }
  branch();
  const candidates = [...front.values()].map((policy) => ({
    policy,
    ...evaluate(policy, channel),
  }));
  candidates.sort((a, b) => b.floor - a.floor || b.sum - a.sum);
  return { explored, count: front.size, leaders: candidates.slice(0, 12) };
}
export function mix(
  entries: { weight: number; policy: Policy }[],
  channel: string,
) {
  if (
    !entries.length ||
    entries.some((a) => !Number.isInteger(a.weight) || a.weight <= 0)
  )
    throw new BadRequestException("Positive integral shares required");
  const n = entries.reduce((s, e) => s + e.weight, 0);
  const pay = atlas.worlds.map(
    (w) =>
      entries.reduce(
        (v, e) => v + play(w, e.policy, channel).total * e.weight,
        0,
      ) / n,
  );
  return { pay, floor: Math.min(...pay), shares: n };
}
