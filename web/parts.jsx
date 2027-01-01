import React from "react";
import { useSelector } from "react-redux";
import { loadAtlases, task } from "./store";
const words = {
  iris: ["shade", "light"],
  echo: ["quiet", "sound"],
  act: ["hold", "release"],
};
export const act = (bit) => `${bit} ${words.act[bit]}`;
export function Cues({ seat, bits, label }) {
  return (
    <div>
      <h3>{label}</h3>
      <ol className="wave">
        {[...bits].map((b, i) => (
          <li key={i} className={b === "1" ? "high" : "low"}>
            <b>{b}</b> {words[seat][b]}
          </li>
        ))}
        {!bits.length && <li className="low">none yet</li>}
      </ol>
    </div>
  );
}
export const explainMessage = (m) =>
  m === "?"
    ? "? : a message was due but the line was underwater. You cannot tell what was sent, and the sender does not know it was lost."
    : m === "_"
      ? "_ : no message for this seat yet."
      : `${m} : your partner chose ${words.act[m]} on the sending beat.`;
export function Download({ name, data }) {
  return (
    <a
      download={name + ".json"}
      href={
        "data:application/json;charset=utf-8," +
        encodeURIComponent(JSON.stringify(data, null, 2))
      }
    >
      Export {name}
    </a>
  );
}
export function Table({ head, rows, caption }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th scope="col" key={i}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Edition() {
  const { editions, rev } = useSelector((s) => s);
  return (
    <label>
      Atlas
      <select
        value={rev}
        onChange={(e) => task(() => loadAtlases(e.target.value))}
      >
        {editions.map((x) => (
          <option key={x.id} value={x.id}>
            {x.title} ({x.id.slice(0, 8)})
          </option>
        ))}
      </select>
    </label>
  );
}
export function Channel({ value, onChange }) {
  return (
    <label>
      Message mode
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="silent">silent: no message</option>
        <option value="iris">iris: Iris sends to Echo</option>
        <option value="echo">echo: Echo sends to Iris</option>
      </select>
    </label>
  );
}
/** One run, reproducible by hand: position = 2 x Iris + Echo. */
export function Trace({ log, trace, upTo = 99, keys }) {
  return (
    <Table
      caption="Run, beat by beat"
      head={[
        "Beat",
        "Iris",
        "Echo",
        "Position",
        "Result",
        "Points",
        "Score",
        "State",
        ...(keys ? ["Iris history", "Echo history"] : []),
      ]}
      rows={log
        .slice(0, upTo)
        .map((r, i) => [
          r.beat,
          act(trace[i].iris),
          act(trace[i].echo),
          r.position,
          <code>{r.tile}</code>,
          r.points,
          r.total,
          r.broken ? r.reason : "intact",
          ...(keys
            ? [<code>{keys[i].iris}</code>, <code>{keys[i].echo}</code>]
            : []),
        ])}
    />
  );
}
