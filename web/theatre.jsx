import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { Link } from "react-router-dom";
import {
  api,
  choose,
  divePath,
  flush,
  loadAtlases,
  refresh,
  task,
} from "./store";
import { act, Channel, Cues, Edition, explainMessage, Trace } from "./parts";
function Keeper() {
  const { view: v, atlas, busy, rev } = useSelector((s) => s),
    [f, F] = useState({
      world: "",
      channel: "silent",
      mode: "rehearsal",
      ticket: "",
      parent: "",
    });
  // One key per intended command, so a lost response can be retried safely.
  const [key, K] = useState(() => crypto.randomUUID());
  useEffect(() => void task(() => loadAtlases()), []);
  const edit = (x) => {
    F({ ...f, ...x });
    K(crypto.randomUUID());
  };
  const send = (body) =>
    task(async () => {
      await api(divePath(), { key, version: v.version, ...body });
      K(crypto.randomUUID());
      await refresh();
    });
  if (v.phase === "Asleep")
    return (
      <section>
        <h2>Open a dive</h2>
        <Edition />
        <label>
          World
          <select
            value={f.world}
            onChange={(e) => edit({ world: e.target.value })}
          >
            <option value="">Choose a world</option>
            {atlas?.worlds.map((w) => (
              <option key={w.id} value={w.id}>
                {w.id} / {w.place}
              </option>
            ))}
          </select>
        </label>
        <Channel value={f.channel} onChange={(channel) => edit({ channel })} />
        <label>
          Designation
          <select
            value={f.mode}
            onChange={(e) => edit({ mode: e.target.value })}
          >
            <option value="rehearsal">rehearsal: guides choose freely</option>
            <option value="official">
              official: one draw from the certified lottery
            </option>
          </select>
        </label>
        {f.mode === "official" && (
          <label>
            TEST MODE ticket index (leave blank for a live draw)
            <input
              type="number"
              min="0"
              value={f.ticket}
              onChange={(e) => edit({ ticket: e.target.value })}
            />
          </label>
        )}
        <label>
          Parent dive (optional)
          <input
            value={f.parent}
            onChange={(e) => edit({ parent: e.target.value })}
          />
        </label>
        <button
          disabled={busy || !f.world}
          onClick={() =>
            send({
              action: "open",
              atlas: rev,
              world: f.world,
              channel: f.channel,
              mode: f.mode,
              ...(f.mode === "official" && f.ticket !== ""
                ? { testTicket: Number(f.ticket) }
                : {}),
              ...(f.parent ? { parent: f.parent } : {}),
            })
          }
        >
          Open dive
        </button>
      </section>
    );
  return (
    <section>
      <h2>
        World {v.world} / {v.place}
      </h2>
      <p>
        Journal version {v.version}. Line: {v.streams.link}. {v.trace.length} of{" "}
        {v.beats} pairs resolved.{" "}
        {Object.keys(v.pending).length > 0 &&
          `${Object.keys(v.pending)[0]} has sealed a choice.`}
      </p>
      {v.draw && (
        <p>
          {v.draw.method === "test" ? "TEST MODE ticket" : "Live ticket"}{" "}
          {v.draw.ticket} of {v.draw.tickets}, entry {v.draw.entry + 1}.
          Guaranteed expectation {v.draw.value}.
        </p>
      )}
      <Trace log={v.result.log} trace={v.trace} keys={v.histories} />
      {v.phase === "Awake" && (
        <button disabled={busy} onClick={() => send({ action: "publish" })}>
          Publish memory
        </button>
      )}
    </section>
  );
}
function Guide() {
  const { view: v, session, drafts, busy, line } = useSelector((s) => s),
    seat = session.role;
  if (v.phase === "Asleep")
    return <p>Waiting for the keeper to open the dive.</p>;
  const mine = drafts.filter((d) => d.kind === "choice"),
    open = mine.find(
      (d) => d.beat === v.beat && ["drafted", "sealed"].includes(d.state),
    );
  const own = [...v.signal.own];
  return (
    <section>
      <h2>
        {v.phase === "Awake"
          ? "The dream has ended"
          : `Beat ${v.beat} of ${v.beats}`}
      </h2>
      <div className="columns">
        <Cues
          seat={seat}
          bits={v.signal.prefix}
          label={seat === "iris" ? "What you see" : "What you hear"}
        />
        <div>
          <h3>Your choices</h3>
          <ol className="wave">
            {own.map((b, i) => (
              <li key={i}>{act(b)}</li>
            ))}
            {!own.length && <li className="low">none yet</li>}
          </ol>
        </div>
      </div>
      <p data-testid="message">Message {explainMessage(v.signal.message)}</p>
      <p className="small">
        History <code data-testid="history">{v.signal.key}</code>
      </p>
      {v.instruction && (
        <p className="notice">
          Your instruction for this history: <b>{act(v.instruction.bit)}</b>
        </p>
      )}
      {v.phase === "Awake" ? (
        <p>Waiting for the keeper to publish.</p>
      ) : v.submitted ? (
        <strong role="status">Choice sealed</strong>
      ) : open ? (
        <strong role="status">Choice drafted on this device</strong>
      ) : (
        <div role="group" aria-label="Your choice">
          {[0, 1].map((bit) => (
            <button
              key={bit}
              className="choice"
              disabled={busy}
              onClick={() => task(() => choose(bit))}
            >
              {act(bit)}
            </button>
          ))}
        </div>
      )}
      {mine.length > 0 && (
        <>
          <h3>Choice record</h3>
          <ul>
            {mine
              .sort((a, b) => a.beat - b.beat)
              .map((d) => (
                <li key={d.key}>
                  Beat {d.beat}: {act(d.bit)}{" "}
                  <span className={"tag " + d.state}>{d.state}</span> {d.why}
                </li>
              ))}
          </ul>
          {line !== "live" && mine.some((d) => d.state === "drafted") && (
            <button onClick={() => task(flush)}>Try sending again</button>
          )}
        </>
      )}
    </section>
  );
}
export function TheatrePage() {
  const { view, session } = useSelector((s) => s);
  if (!view) return <p>Opening…</p>;
  return (
    <>
      <h1>{view.title}</h1>
      <p>
        <strong data-testid="phase">{view.phase}</strong>
        {view.channel && ` / ${view.channel} mode / ${view.mode}`}
      </p>
      {view.phase === "Published" ? (
        <p>
          This performance is public. <Link to="/archive">Open the record</Link>
        </p>
      ) : session.role === "keeper" ? (
        <Keeper />
      ) : (
        <Guide />
      )}
    </>
  );
}
