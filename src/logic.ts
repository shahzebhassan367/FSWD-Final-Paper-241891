import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

// Pure domain layer: no HTTP, database or clock access in this file.
export type Seat = "iris" | "echo";
export type World = {
  id: string;
  place: string;
  iris: string;
  echo: string;
  link: string;
  tiles: string[];
};
export type Atlas = {
  title: string;
  weights: number[];
  sendAfter: number;
  worlds: World[];
};
export type Frame = { iris: number; echo: number };
export type Policy = Record<string, number>;
export type Case = { world: string; link: string };
export const seats: Seat[] = ["iris", "echo"];
export const channels = ["silent", "iris", "echo"];
export const MAX_ATLAS_BYTES = 16384;

export class AtlasError extends Error {}
const fail = (m: string): never => {
  throw new AtlasError(m);
};
function fields(o: unknown, names: string[], where: string) {
  if (typeof o !== "object" || o === null || Array.isArray(o))
    fail(where + " must be an object");
  const keys = Object.keys(o as object);
  for (const k of keys) if (!names.includes(k)) fail(`${where}: unknown ${k}`);
  for (const n of names) if (!keys.includes(n)) fail(`${where}: missing ${n}`);
}
const text = (v: unknown, where: string) => {
  if (typeof v !== "string" || !v.trim() || v.length > 120)
    fail(where + " must be nonempty text of at most 120 characters");
};
export function parseAtlas(source: string): Atlas {
  if (Buffer.byteLength(source) > MAX_ATLAS_BYTES) fail("Atlas is too large");
  let a: any;
  try {
    a = JSON.parse(source);
  } catch {
    fail("Atlas is not valid JSON");
  }
  fields(a, ["title", "weights", "sendAfter", "worlds"], "atlas");
  text(a.title, "title");
  const int = (n: unknown, lo: number, hi: number) =>
    Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  if (!Array.isArray(a.weights) || !int(a.weights.length, 2, 3))
    fail("weights must contain two or three beats");
  if (!a.weights.every((n: unknown) => int(n, 1, 9)))
    fail("weights must be integers from 1 to 9");
  const H = a.weights.length;
  if (!int(a.sendAfter, 1, H - 1)) fail("sendAfter must be from 1 to H-1");
  if (!Array.isArray(a.worlds) || !int(a.worlds.length, 2, 8))
    fail("worlds must contain two to eight entries");
  const seen = new Set<string>();
  const bits = new RegExp(`^[01]{${H}}$`);
  for (const w of a.worlds) {
    fields(w, ["id", "place", "iris", "echo", "link", "tiles"], "world");
    if (typeof w.id !== "string" || !/^[A-Z]$/.test(w.id))
      fail("world id must be one uppercase letter");
    if (seen.has(w.id)) fail("duplicate world " + w.id);
    seen.add(w.id);
    text(w.place, `world ${w.id} place`);
    for (const s of seats)
      if (typeof w[s] !== "string" || !bits.test(w[s]))
        fail(`world ${w.id} ${s} must be ${H} binary symbols`);
    if (w.link !== "clear" && w.link !== "lost")
      fail(`world ${w.id} link must be clear or lost`);
    if (!Array.isArray(w.tiles) || w.tiles.length !== H)
      fail(`world ${w.id} must have ${H} tiles`);
    if (!w.tiles.every(isTile)) fail(`world ${w.id} has an invalid tile`);
  }
  return JSON.parse(canonical(a));
}
export const isTile = (t: unknown) =>
  typeof t === "string" && /^[+\-X]{4}$/.test(t);
/** Fixed field order, worlds ascending by identifier, no whitespace. */
export function canonical(a: Atlas) {
  return JSON.stringify({
    title: a.title,
    weights: a.weights,
    sendAfter: a.sendAfter,
    worlds: [...a.worlds]
      .sort((x, y) => (x.id < y.id ? -1 : 1))
      .map(({ id, place, iris, echo, link, tiles }) => ({
        id,
        place,
        iris,
        echo,
        link,
        tiles,
      })),
  });
}
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const revision = (a: Atlas) => sha(canonical(a));
export const atlasSource = readFileSync(
  process.env.ATLAS_FILE || "data/lantern.json",
  "utf8",
);
export const atlas = parseAtlas(atlasSource);

export function cue(
  w: World,
  seat: Seat,
  trace: Frame[],
  channel: string,
  a = atlas,
) {
  const t = trace.length;
  const received = channel !== "silent" && channel !== seat && t >= a.sendAfter;
  const message = received
    ? w.link === "lost"
      ? "?"
      : String(trace[a.sendAfter - 1][channel as Seat])
    : "_";
  const prefix = w[seat].slice(0, t + 1);
  const own = trace.map((f) => f[seat]).join("");
  return { prefix, own, message, key: [seat, prefix, own, message].join("/") };
}
export function score(w: World, trace: Frame[], a = atlas) {
  let total = 0,
    lastMiss = false,
    broken = false,
    reason: string | null = null;
  const log = trace.map(({ iris, echo }, i) => {
    const position = iris * 2 + echo;
    const tile = w.tiles[i][position];
    if (!broken && tile === "X") reason = `Beat ${i + 1}: X tile`;
    else if (!broken && tile === "-" && lastMiss)
      reason = `Beats ${i} and ${i + 1}: two consecutive misses`;
    broken = reason !== null;
    lastMiss = tile === "-";
    const points = tile === "+" ? a.weights[i] : 0;
    total += points;
    return { beat: i + 1, position, tile, points, total, broken, reason };
  });
  // total is diagnostic; only an intact run has an eligible final score.
  return { total, broken, reason, eligible: broken ? null : total, log };
}
export function play(w: World, p: Policy, channel: string, a = atlas) {
  const trace: Frame[] = [],
    keys: string[] = [];
  for (let t = 0; t < a.weights.length; t++) {
    const f = { iris: 0, echo: 0 };
    for (const seat of seats) {
      const k = cue(w, seat, trace, channel, a).key;
      keys.push(k);
      if (p[k] !== 0 && p[k] !== 1)
        return { need: k, trace, keys, ...score(w, trace, a) };
      f[seat] = p[k];
    }
    trace.push(f);
  }
  return { need: null, trace, keys, ...score(w, trace, a) };
}
export function casesOf(a: Atlas, amended = false): Case[] {
  return a.worlds.flatMap((w) =>
    amended && w.link === "clear"
      ? [
          { world: w.id, link: "clear" },
          { world: w.id, link: "lost" },
        ]
      : [{ world: w.id, link: w.link }],
  );
}
export const worldOf = (a: Atlas, c: Case): World => ({
  ...a.worlds.find((w) => w.id === c.world)!,
  link: c.link,
});
export function evaluate(
  p: Policy,
  channel: string,
  a = atlas,
  cases = casesOf(a),
) {
  const rows = cases.map((c) => ({
    ...c,
    ...play(worldOf(a, c), p, channel, a),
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
/** Reachable rows, ASCII ordered, LF joined without a trailing separator. */
export const tableText = (p: Policy) =>
  Object.keys(p)
    .sort()
    .map((k) => k + "=" + p[k])
    .join("\n");

export type Options = {
  cases?: Case[];
  fixed?: Policy; // rows whose bit is already decided
  unit?: number; // explore one assignment of the first beat
};
export type Found = {
  explored: number;
  excluded: number;
  front: Map<string, Policy>;
};
/**
 * Joint beat-by-beat enumeration. A local history is one vertex, so it gets one
 * bit for all cases sharing it. The only pruning rule is a fracture: it is
 * irreversible, so no extension of the partial table can be safe.
 */
export function explore(a: Atlas, channel: string, o: Options = {}): Found {
  const cases = o.cases ?? casesOf(a),
    H = a.weights.length,
    worlds = cases.map((c) => worldOf(a, c)),
    traces: Frame[][] = cases.map(() => []),
    table: Policy = {},
    front = new Map<string, Policy>(),
    texts = new Map<string, string>();
  let explored = 0,
    excluded = 0;
  function beat(t: number, totals: number[], misses: boolean[]) {
    if (t === H) {
      const id = totals.join(","),
        tt = tableText(table);
      if (!front.has(id) || tt < texts.get(id)!) {
        front.set(id, { ...table });
        texts.set(id, tt);
      }
      return;
    }
    const k = worlds.map((w, i) => [
      cue(w, "iris", traces[i], channel, a).key,
      cue(w, "echo", traces[i], channel, a).key,
    ]);
    const keys = [...new Set(k.flat())].sort();
    const at = new Map(keys.map((x, i) => [x, i]));
    // a case can be resolved once its later key has a bit
    const ready: number[][] = keys.map(() => []);
    k.forEach((pair, i) =>
      ready[Math.max(at.get(pair[0])!, at.get(pair[1])!)].push(i),
    );
    const total2 = [...totals],
      miss2 = [...misses];
    const assign = (n: number, code: number) => {
      if (n === keys.length) {
        if (t === 0 && o.unit !== undefined && code !== o.unit) return;
        k.forEach(([i, e], c) =>
          traces[c].push({ iris: table[i], echo: table[e] }),
        );
        beat(t + 1, [...total2], [...miss2]);
        traces.forEach((x) => x.pop());
        return;
      }
      const key = keys[n],
        forced = o.fixed?.[key];
      for (const bit of forced === undefined ? [0, 1] : [forced]) {
        table[key] = bit;
        explored++;
        let ok = true;
        for (const c of ready[n]) {
          const tile = worlds[c].tiles[t][table[k[c][0]] * 2 + table[k[c][1]]];
          if (tile === "X" || (tile === "-" && misses[c])) {
            ok = false;
            excluded++;
            break;
          }
          total2[c] = totals[c] + (tile === "+" ? a.weights[t] : 0);
          miss2[c] = tile === "-";
        }
        if (ok) assign(n + 1, code * 2 + bit);
      }
      delete table[key];
    };
    assign(0, 0);
  }
  beat(
    0,
    cases.map(() => 0),
    cases.map(() => false),
  );
  return { explored, excluded, front };
}
export function unitCount(a: Atlas) {
  const n = seats.reduce(
    (s, x) => s + new Set(a.worlds.map((w) => w[x][0])).size,
    0,
  );
  return 2 ** n;
}
export function merge(into: Map<string, Policy>, from: Map<string, Policy>) {
  for (const [id, p] of from) {
    const old = into.get(id);
    if (!old || tableText(p) < tableText(old)) into.set(id, p);
  }
  return into;
}
export function rank(
  front: Map<string, Policy>,
  a: Atlas,
  channel: string,
  cases: Case[],
) {
  const all = [...front.values()].map((policy) => ({
    policy,
    ...evaluate(policy, channel, a, cases),
  }));
  return all.sort(
    (x, y) =>
      y.floor - x.floor ||
      y.sum - x.sum ||
      (tableText(x.policy) < tableText(y.policy) ? -1 : 1),
  );
}
export function search(channel: string, a = atlas, o: Options = {}) {
  const cases = o.cases ?? casesOf(a),
    f = explore(a, channel, { ...o, cases }),
    leaders = rank(f.front, a, channel, cases),
    best = leaders[0];
  return {
    channel,
    cases,
    explored: f.explored,
    excluded: f.excluded,
    count: f.front.size,
    verdict: best ? "Safe policy" : "No safe policy",
    floor: best ? best.floor : null,
    floorWorlds: best
      ? best.rows.filter((r) => r.total === best.floor).map((r) => r.world)
      : [],
    table: best ? tableText(best.policy) : null,
    leaders,
  };
}

// ---- exact rationals ----
export type Q = { n: bigint; d: bigint };
const gcd = (a: bigint, b: bigint): bigint => {
  if (a < 0n) a = -a;
  while (b) [a, b] = [b, a % b];
  return a;
};
export const q = (n: bigint, d = 1n): Q => {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d < 0n ? -d : d) || 1n;
  return { n: n / g, d: d / g };
};
const sub = (a: Q, b: Q) => q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Q, b: Q) => q(a.n * b.n, a.d * b.d);
const div = (a: Q, b: Q) => q(a.n * b.d, a.d * b.n);
export const add = (a: Q, b: Q) => q(a.n * b.d + b.n * a.d, a.d * b.d);
export const less = (a: Q, b: Q) => a.n * b.d < b.n * a.d;
export const show = (a: Q) => (a.d === 1n ? `${a.n}` : `${a.n}/${a.d}`);
export const parseQ = (s: string) => {
  const m = /^(-?\d+)(?:\/([1-9]\d*))?$/.exec(s);
  if (!m) throw Error("Invalid rational");
  return q(BigInt(m[1]), BigInt(m[2] ?? 1));
};
export const gain = (a: string, b: string) => show(sub(parseQ(a), parseQ(b)));
/** Integer shares proportional to the given rationals. */
export function tickets(ps: Q[]) {
  const l = ps.reduce((m, p) => (m * p.d) / gcd(m, p.d), 1n);
  const ns = ps.map((p) => (p.n * l) / p.d),
    g = ns.reduce((x, y) => gcd(x, y), 0n) || 1n;
  return ns.map((n) => Number(n / g));
}
/**
 * Matrix game by exact condensed simplex with Bland's rule. Payoffs are shifted
 * by +1 so the value is positive. One optimal tableau yields both p and q.
 */
export function maximin(S: number[][]) {
  const m = S.length,
    n = S[0].length;
  const T = S.map((r) => [...r.map((v) => q(BigInt(v + 1))), q(1n)]);
  T.push([...S[0].map(() => q(-1n)), q(0n)]);
  const col = S[0].map((_, i) => i), // world variables 0..n-1
    row = S.map((_, j) => n + j); // policy slacks
  for (;;) {
    let c = -1;
    for (let i = 0; i < n; i++)
      if (T[m][i].n < 0n && (c < 0 || col[i] < col[c])) c = i;
    if (c < 0) break;
    let r = -1,
      best = q(0n);
    for (let j = 0; j < m; j++) {
      if (T[j][c].n <= 0n) continue;
      const ratio = div(T[j][n], T[j][c]);
      if (
        r < 0 ||
        less(ratio, best) ||
        (!less(best, ratio) && row[j] < row[r])
      ) {
        r = j;
        best = ratio;
      }
    }
    const pv = T[r][c];
    for (let j = 0; j <= m; j++)
      if (j !== r)
        for (let i = 0; i <= n; i++)
          if (i !== c) T[j][i] = sub(T[j][i], div(mul(T[j][c], T[r][i]), pv));
    for (let j = 0; j <= m; j++)
      if (j !== r) T[j][c] = div(q(-T[j][c].n, T[j][c].d), pv);
    for (let i = 0; i <= n; i++) if (i !== c) T[r][i] = div(T[r][i], pv);
    T[r][c] = div(q(1n), pv);
    [col[c], row[r]] = [row[r], col[c]];
  }
  const z = T[m][n],
    p = S.map(() => q(0n)),
    w = S[0].map(() => q(0n));
  col.forEach((v, i) => v >= n && (p[v - n] = div(T[m][i], z)));
  row.forEach((v, j) => v < n && (w[v] = div(T[j][n], z)));
  return { value: sub(div(q(1n), z), q(1n)), p, q: w };
}
export type Entry = { weight: number; policy: Policy };
export function certify(a: Atlas, channel: string, amended = false) {
  const cases = casesOf(a, amended),
    found = explore(a, channel, { cases });
  return certifyFront(a, channel, amended, found);
}
export function certifyFront(
  a: Atlas,
  channel: string,
  amended: boolean,
  found: Found,
) {
  const cases = casesOf(a, amended);
  const base = {
    format: "lucid-certificate/1",
    atlas: revision(a),
    title: a.title,
    channel,
    amended,
    cases,
    safeVectors: found.front.size,
    explored: found.explored,
    excluded: found.excluded,
  };
  if (!found.front.size)
    return {
      ...base,
      verdict: "No safe policy",
      value: null,
      entries: [],
      q: [],
    };
  const ranked = rank(found.front, a, channel, cases),
    g = maximin(ranked.map((r) => r.pay)),
    used = ranked.map((r, i) => ({ r, p: g.p[i] })).filter((x) => x.p.n > 0n),
    shares = tickets(used.map((x) => x.p));
  const expect = cases.map((_, i) =>
    used.reduce((s, x) => add(s, mul(x.p, q(BigInt(x.r.pay[i])))), q(0n)),
  );
  return {
    ...base,
    verdict: "Optimal",
    pureFloor: ranked[0].floor,
    pureTable: tableText(ranked[0].policy),
    value: show(g.value),
    entries: used.map((x, i) => ({
      weight: shares[i],
      probability: show(x.p),
      policy: x.r.policy,
      pay: x.r.pay,
    })),
    q: g.q.map(show),
    qTickets: tickets(g.q),
    expectations: expect.map(show),
    tight: cases.filter((_, i) => show(expect[i]) === show(g.value)),
    upperBound: {
      value: show(g.value),
      statement:
        "Every safe policy averages at most this value against q, therefore so does every lottery, and a minimum never exceeds an average.",
    },
  };
}
export type Certificate = ReturnType<typeof certifyFront>;
export function mix(
  entries: Entry[],
  channel: string,
  a = atlas,
  cases = casesOf(a),
) {
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.some((e) => !Number.isSafeInteger(e?.weight) || e.weight <= 0)
  )
    throw new AtlasError("Positive integral shares required");
  const rows = entries.map((e) => evaluate(e.policy, channel, a, cases));
  if (rows.some((r) => !r.safe))
    throw new AtlasError("Every supported policy must be safe in every world");
  const n = entries.reduce((s, e) => s + e.weight, 0);
  const exact = cases.map((_, i) =>
    q(
      entries.reduce((v, e, j) => v + BigInt(rows[j].pay[i] * e.weight), 0n),
      BigInt(n),
    ),
  );
  const low = exact.reduce((x, y) => (less(y, x) ? y : x));
  const num = (x: Q) => Number(x.n) / Number(x.d);
  return {
    pay: exact.map(num),
    floor: num(low),
    shares: n,
    exact: exact.map(show),
    exactFloor: show(low),
  };
}

// ---- private analyses ----
export function keeper(a = atlas) {
  const H = a.weights.length;
  const rows = a.worlds.map((w) => {
    let best: { score: number; trace: Frame[] } | null = null;
    for (let code = 0; code < 4 ** H; code++) {
      const trace = a.weights.map((_, t) => {
        const d = Math.floor(code / 4 ** (H - 1 - t)) % 4;
        return { iris: d >> 1, echo: d & 1 };
      });
      const s = score(w, trace, a);
      if (!s.broken && (!best || s.total > best.score))
        best = { score: s.total, trace };
    }
    return {
      world: w.id,
      score: best?.score ?? null,
      trace: best?.trace ?? [],
    };
  });
  const lost = rows.filter((r) => r.score === null).map((r) => r.world);
  return {
    rows,
    impossible: lost,
    value: lost.length ? null : Math.min(...rows.map((r) => r.score!)),
  };
}
/** First local history at which a per-world plan demands two different bits. */
export function localViolation(
  plan: { world: string; trace: Frame[] }[],
  channel: string,
  a = atlas,
) {
  const seen = new Map<string, { world: string; bit: number }>();
  for (let t = 0; t < a.weights.length; t++)
    for (const r of plan) {
      if (!r.trace[t]) continue;
      const w = a.worlds.find((x) => x.id === r.world)!;
      for (const seat of seats) {
        const key = cue(w, seat, r.trace.slice(0, t), channel, a).key,
          bit = r.trace[t][seat],
          old = seen.get(key);
        if (old && old.bit !== bit)
          return {
            beat: t + 1,
            key,
            first: old,
            second: { world: r.world, bit },
          };
        if (!old) seen.set(key, { world: r.world, bit });
      }
    }
  return null;
}
export function informationMap(
  p: Policy,
  channel: string,
  beat: number,
  a = atlas,
) {
  const edges = a.worlds.map((w) => {
    const trace = play(w, p, channel, a).trace.slice(0, beat - 1);
    const pairs = [0, 1, 2, 3].filter(
      (d) => !score(w, [...trace, { iris: d >> 1, echo: d & 1 }], a).broken,
    );
    return {
      world: w.id,
      iris: cue(w, "iris", trace, channel, a).key,
      echo: cue(w, "echo", trace, channel, a).key,
      intact: pairs.map((d) => `${d >> 1}${d & 1}`),
    };
  });
  const group = (s: Seat) =>
    edges.reduce<Record<string, string[]>>((g, e) => {
      (g[e[s]] ??= []).push(e.world);
      return g;
    }, {});
  return { beat, channel, iris: group("iris"), echo: group("echo"), edges };
}
/** Smallest world subset without a common safe continuation of fixed prefixes. */
export function dispute(p: Policy, channel: string, beat: number, a = atlas) {
  const fixed: Policy = Object.fromEntries(
    Object.entries(p).filter(([k]) => k.split("/")[1].length < beat),
  );
  const ids = a.worlds.map((w) => w.id);
  const subsets = (n: number, from = 0): string[][] =>
    n === 0
      ? [[]]
      : ids
          .slice(from)
          .flatMap((id, i) =>
            subsets(n - 1, from + i + 1).map((rest) => [id, ...rest]),
          );
  const all = explore(a, channel, { fixed });
  if (all.front.size) {
    const policy = rank(all.front, a, channel, casesOf(a))[0].policy;
    return { beat, fixed, conflict: null, continuation: tableText(policy) };
  }
  for (let n = 1; n <= ids.length; n++)
    for (const s of subsets(n)) {
      const cases = casesOf(a).filter((c) => s.includes(c.world));
      const f = explore(a, channel, { cases, fixed });
      if (!f.front.size)
        return {
          beat,
          fixed,
          conflict: s,
          explored: f.explored,
          continuation: null,
        };
    }
  throw Error("unreachable");
}
/** Each seat draws alone: pair Iris's table from one ticket with Echo's from another. */
export function independentDraw(entries: Entry[], channel: string, a = atlas) {
  const n = entries.reduce((s, e) => s + e.weight, 0);
  const only = (p: Policy, s: Seat) =>
    Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith(s)));
  const rows = entries.flatMap((x, i) =>
    entries.map((y, j) => {
      const r = evaluate(
        { ...only(x.policy, "iris"), ...only(y.policy, "echo") },
        channel,
        a,
      );
      return {
        iris: i,
        echo: j,
        chance: show(q(BigInt(x.weight * y.weight), BigInt(n * n))),
        pay: r.rows.map((w) =>
          w.need ? "undefined" : w.broken ? "X" : w.total,
        ),
        safe: r.safe,
      };
    }),
  );
  return { rows, safe: rows.every((r) => r.safe) };
}

// ---- bitemporal corrections ----
export type Correction = {
  sequence: number;
  world: string;
  first: number; // inclusive beat
  end: number; // exclusive beat
  tiles: string[];
};
export function effective(
  a: Atlas,
  corrections: Correction[],
  world: string,
  beat: number,
  sequence: number,
) {
  const hit = corrections
    .filter(
      (c) =>
        c.world === world &&
        c.sequence <= sequence &&
        c.first <= beat &&
        beat < c.end,
    )
    .sort((x, y) => y.sequence - x.sequence)[0];
  const original = a.worlds.find((w) => w.id === world)!.tiles[beat - 1];
  return hit
    ? {
        tile: hit.tiles[beat - hit.first],
        source: { sequence: hit.sequence, interval: [hit.first, hit.end] },
      }
    : { tile: original, source: { sequence: 0, interval: [beat, beat + 1] } };
}
export function correctedAtlas(
  a: Atlas,
  cs: Correction[],
  sequence: number,
): Atlas {
  return {
    ...a,
    worlds: a.worlds.map((w) => ({
      ...w,
      tiles: w.tiles.map(
        (_, i) => effective(a, cs, w.id, i + 1, sequence).tile,
      ),
    })),
  };
}
export function interpret(
  a: Atlas,
  cs: Correction[],
  world: string,
  trace: Frame[],
  sequence: number,
) {
  const b = correctedAtlas(a, cs, sequence),
    r = score(
      b.worlds.find((w) => w.id === world)!,
      trace,
      b,
    );
  return {
    sequence,
    ...r,
    log: r.log.map((row) => ({
      ...row,
      pair: `${trace[row.beat - 1].iris}${trace[row.beat - 1].echo}`,
      effectiveTile: b.worlds.find((w) => w.id === world)!.tiles[row.beat - 1],
      source: effective(a, cs, world, row.beat, sequence).source,
    })),
  };
}
