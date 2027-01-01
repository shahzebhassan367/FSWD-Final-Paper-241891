// node scripts/generate.cjs seed [impossible] : an atlas in the supplied format.
function random(seed) {
  let x = seed >>> 0 || 1; // xorshift32: the seed alone reproduces a case
  return (n) => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
}
function generate(seed, { beats, worlds, impossible = false } = {}) {
  const r = random(Math.imul(seed, 2654435761)),
    H = beats ?? 2 + r(2),
    n = worlds ?? 2 + r(H === 2 ? 3 : 2);
  const bits = () => Array.from({ length: H }, () => r(2)).join("");
  const tile = () => Array.from({ length: 4 }, () => "++++---X"[r(8)]).join("");
  const list = Array.from({ length: n }, (_, i) => ({
    id: String.fromCharCode(65 + i),
    place: "Generated place " + (i + 1),
    iris: bits(),
    echo: bits(),
    link: r(3) ? "clear" : "lost",
    tiles: Array.from({ length: H }, tile),
  }));
  // A repeated prefix, then a second name with exactly the same signals.
  list[1].iris = list[0].iris.slice(0, H - 1) + r(2);
  if (n > 2) Object.assign(list[2], { iris: list[0].iris, echo: list[0].echo });
  if (seed % 2) list[0].link = "lost";
  if (impossible) list[n - 1].tiles[0] = "XXXX";
  return {
    title: "Generated " + seed,
    weights: Array.from({ length: H }, () => 1 + r(9)),
    sendAfter: 1 + r(H - 1),
    worlds: list,
  };
}
module.exports = { generate, random };
if (require.main === module)
  console.log(
    JSON.stringify(
      generate(Number(process.argv[2] || 1), {
        impossible: process.argv[3] === "impossible",
      }),
      null,
      2,
    ),
  );
