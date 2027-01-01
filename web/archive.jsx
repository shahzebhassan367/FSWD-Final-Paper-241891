import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { annotate, api, divePath, flush, task } from "./store";
import { act, Cues, Download, explainMessage, Table, Trace } from "./parts";
function Replay({ v }) {
  const [step, S] = useState(0),
    [playing, P] = useState(false);
  useEffect(() => {
    if (!playing) return;
    if (step >= v.trace.length) return P(false);
    const t = setTimeout(() => S(step + 1), 1100);
    return () => clearTimeout(t);
  }, [playing, step]);
  return (
    <section>
      <h2>Replay</h2>
      <div role="group" aria-label="Replay controls">
        <button onClick={() => S(Math.max(0, step - 1))} disabled={!step}>
          Back
        </button>
        <button
          onClick={() => {
            if (step >= v.trace.length) S(0);
            P(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button onClick={() => S(step + 1)} disabled={step >= v.trace.length}>
          Step
        </button>
      </div>
      <p role="status">
        Beat {step} of {v.trace.length}
      </p>
      {step > 0 && (
        <div className="columns">
          <div>
            <Cues
              seat="iris"
              bits={v.streams.iris.slice(0, step)}
              label="Iris"
            />
            <code>{v.histories[step - 1].iris}</code>
            <p>Chose {act(v.trace[step - 1].iris)}</p>
          </div>
          <div>
            <Cues
              seat="echo"
              bits={v.streams.echo.slice(0, step)}
              label="Echo"
            />
            <code>{v.histories[step - 1].echo}</code>
            <p>Chose {act(v.trace[step - 1].echo)}</p>
          </div>
        </div>
      )}
      <Trace log={v.result.log} trace={v.trace} upTo={step} />
    </section>
  );
}
function Original({ beats }) {
  const [beat, B] = useState(1),
    [p, P] = useState(null);
  useEffect(
    () => void task(async () => P(await api(divePath("?beat=" + beat)))),
    [beat],
  );
  return (
    <section>
      <h2>Your original private view</h2>
      <label>
        At the start of beat
        <select value={beat} onChange={(e) => B(+e.target.value)}>
          {Array.from({ length: beats }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      {p && (
        <p>
          <code>{p.signal.key}</code>. Message{" "}
          {explainMessage(p.signal.message)}
        </p>
      )}
    </section>
  );
}
function Corrections({ v, keeper }) {
  const [r, R] = useState(null),
    [seq, Q] = useState(null),
    [f, F] = useState({ first: 1, end: 3, tiles: "", reason: "" });
  const load = async (q) => {
    const x = await api(
      divePath("/interpretation" + (q === null ? "" : "?sequence=" + q)),
    );
    R(x);
  };
  useEffect(() => void task(() => load(seq)), [seq]);
  if (!r) return null;
  const block = (x, title) => (
    <div>
      <h3>{title}</h3>
      <p>
        {x.broken
          ? `Fractured: ${x.reason}. No eligible score (${x.total} points for diagnosis).`
          : `Intact, score ${x.total}.`}
      </p>
      <Table
        caption={title}
        head={["Beat", "Pair", "Tile", "Result", "Score", "Source"]}
        rows={x.log.map((l) => [
          l.beat,
          l.pair,
          <code>{l.effectiveTile}</code>,
          l.tile,
          l.total,
          l.source.sequence
            ? `correction ${l.source.sequence} [${l.source.interval})`
            : "original atlas",
        ])}
      />
    </div>
  );
  return (
    <section>
      <h2>Interpretations</h2>
      <label>
        Archive sequence
        <select value={seq ?? r.latest} onChange={(e) => Q(+e.target.value)}>
          {Array.from({ length: r.latest + 1 }, (_, i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
      </label>
      <div className="pair">
        {block(r.original, "As played")}
        {block(
          r.reinterpretation,
          `Same choices, sequence ${r.reinterpretation.sequence}`,
        )}
      </div>
      <p className="small">
        A correction never changes the performance. For a new policy search
        under corrected tiles, set the archive sequence in the Policy lab.
      </p>
      {keeper && (
        <details>
          <summary>Add a correction for world {v.world}</summary>
          {[
            ["first", "First beat (included)", "number"],
            ["end", "End beat (not included)", "number"],
            ["tiles", "Tiles, separated by spaces", "text"],
            ["reason", "Reason", "text"],
          ].map(([k, label, type]) => (
            <label key={k}>
              {label}
              <input
                type={type}
                value={f[k]}
                onChange={(e) => F({ ...f, [k]: e.target.value })}
              />
            </label>
          ))}
          <button
            onClick={() =>
              task(async () => {
                await api(`api/atlases/${v.atlas}/corrections`, {
                  world: v.world,
                  first: +f.first,
                  end: +f.end,
                  tiles: f.tiles.trim().split(/\s+/),
                  reason: f.reason,
                });
                Q(null);
                await load(null);
              })
            }
          >
            Append correction
          </button>
        </details>
      )}
    </section>
  );
}
function Notes({ beats }) {
  const { drafts } = useSelector((s) => s),
    [n, N] = useState({ visible: [] }),
    [f, F] = useState({ beat: 1, text: "" });
  const load = async () => N(await api(divePath("/notes")));
  const change = (...a) =>
    task(async () => {
      await annotate(...a);
      await load();
    });
  useEffect(() => void task(load), []);
  const waiting = drafts.filter(
    (d) => d.kind === "note" && d.state === "drafted",
  );
  return (
    <section>
      <h2>Restoration notes</h2>
      <label>
        Beat
        <select
          value={f.beat}
          onChange={(e) => F({ ...f, beat: +e.target.value })}
        >
          {Array.from({ length: beats }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      <label>
        Note
        <input
          maxLength={90}
          value={f.text}
          onChange={(e) => F({ ...f, text: e.target.value })}
        />
      </label>
      <button
        disabled={!f.text.trim()}
        onClick={() =>
          change(f.beat, f.text, "add", []).then(() => F({ ...f, text: "" }))
        }
      >
        Add note
      </button>
      {waiting.length > 0 && (
        <p>
          {waiting.length} waiting for a connection{" "}
          <button
            onClick={() => task(async () => (await flush(), await load()))}
          >
            Send now
          </button>
        </p>
      )}
      <ul>
        {n.visible.map((x) => (
          <li key={x.beat + x.text}>
            Beat {x.beat}: {x.text} ({x.authors.join(", ")}){" "}
            <button
              aria-label={"Remove " + x.text}
              onClick={() => change(x.beat, x.text, "remove", x.tags)}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
export function ArchivePage() {
  const { view: v, session, dive } = useSelector((s) => s),
    keeper = session.role === "keeper",
    [rows, R] = useState([]),
    [done, D] = useState(null);
  const allowed = keeper || v?.phase === "Published";
  useEffect(() => {
    if (allowed)
      task(async () => {
        R(await api(divePath("/events")));
        D(await api(divePath("/bulletins")));
      });
  }, [allowed, v?.version]);
  if (!allowed)
    return <p>The record opens after the keeper publishes the dive.</p>;
  const pub = v.phase === "Published";
  return (
    <>
      <h1>Archive: {dive}</h1>
      {pub && (
        <>
          <section>
            <h2>
              World {v.world}, {v.place}:{" "}
              {v.result.eligible ?? "no eligible score"}
            </h2>
            <p>
              {v.result.broken
                ? `Fractured. ${v.result.reason}. ${v.result.total} points for diagnosis.`
                : "Intact."}
            </p>
            {v.draw && (
              <>
                <p>
                  {v.draw.method === "test" ? "TEST MODE" : "Live"} ticket{" "}
                  {v.draw.ticket} from 0 to {v.draw.tickets - 1} selected entry{" "}
                  {v.draw.entry + 1}. The world was fixed before the draw.
                  Certified guarantee: {v.draw.value} on average, not for every
                  ticket.
                </p>
                <Table
                  caption="Ticket intervals"
                  head={["Entry", "From", "Up to (not included)"]}
                  rows={v.draw.intervals.map((i) => [
                    i.entry + 1,
                    i.from,
                    i.to,
                  ])}
                />
              </>
            )}
          </section>
          <Replay v={v} />
          {!keeper && <Original beats={v.beats} />}
          <Corrections v={v} keeper={keeper} />
          <Notes beats={v.beats} />
        </>
      )}
      <section>
        <h2>Journal</h2>
        <Table
          caption="Accepted decisions"
          head={["Version", "Actor", "Action", "Beat", "Bit"]}
          rows={rows.map((e) => [
            e.version,
            e.actor,
            e.command.action,
            e.beat ?? "",
            e.command.bit ?? "",
          ])}
        />
        {done && (
          <p>
            Projections complete through version {done.rows.length}.{" "}
            {done.next && `Version ${done.next.version} is ${done.next.state}.`}
          </p>
        )}
        <Download name={dive} data={rows} />
      </section>
    </>
  );
}
