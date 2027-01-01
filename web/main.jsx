import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useDispatch, useSelector } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import { enqueue, remove, pending } from "./queue";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";
const slice = createSlice({
  name: "dream",
  initialState: {},
  reducers: { load: (s, a) => ({ ...s, ...a.payload }) },
});
const store = configureStore({ reducer: slice.reducer });
function Download({ name, data }) {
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
function Wave({ bits, label }) {
  return (
    <div>
      <b>{label}</b>
      <div className="wave">
        {[...bits].map((b, i) => (
          <span key={i} className={b === "1" ? "high" : "low"}>
            {b}
          </span>
        ))}
      </div>
    </div>
  );
}
function Laboratory({ atlas, api, path, task, busy }) {
  const [channel, C] = useState("silent"),
    [plan, P] = useState(),
    [mix, M] = useState([]),
    [result, R] = useState();
  const change = () => {
    P(null);
    M([]);
    R(null);
  };
  return (
    <>
      <section>
        <h2>Atlas</h2>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {["World", "Place", "Iris", "Echo", "Link", "Tiles"].map(
                  (x) => (
                    <th key={x}>{x}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {atlas.worlds.map((w) => (
                <tr key={w.id}>
                  <td>{w.id}</td>
                  <td>{w.place}</td>
                  <td>{w.iris}</td>
                  <td>{w.echo}</td>
                  <td>{w.link}</td>
                  <td>
                    <code>{w.tiles.join(" / ")}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Weights {atlas.weights.join(" · ")} / Signal after beat{" "}
          {atlas.sendAfter}
        </p>
      </section>
      <section>
        <h2>Policy lab</h2>
        <label>
          Channel
          <select
            value={channel}
            onChange={(e) => {
              C(e.target.value);
              change();
            }}
          >
            {["silent", "iris", "echo"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <button
          disabled={busy}
          onClick={() =>
            task(async () => P(await api(path + "/plan?channel=" + channel)))
          }
        >
          Search policies
        </button>
        {plan && (
          <>
            <p>
              {plan.explored} branches / {plan.count} classes
            </p>
            {plan.leaders.map((p, i) => (
              <details key={i}>
                <summary>
                  Plan {i + 1} · floor {p.floor} · [{p.pay.join(", ")}]
                </summary>
                <button
                  onClick={() => M([...mix, { weight: 1, policy: p.policy }])}
                >
                  Add to lottery
                </button>
                {p.rows.map((r) => (
                  <p key={r.world}>
                    {r.world} /{" "}
                    {r.trace.map((f) => String(f.iris) + f.echo).join(" → ")} /{" "}
                    {r.total}
                  </p>
                ))}
                <pre>{JSON.stringify(p.policy, null, 2)}</pre>
              </details>
            ))}
            <Download name="policies" data={plan} />
          </>
        )}
      </section>
      {mix.length > 0 && (
        <section>
          <h2>Shared draw</h2>
          {mix.map((x, i) => (
            <label key={i}>
              Shares for entry {i + 1}
              <input
                type="number"
                min="1"
                value={x.weight}
                onChange={(e) =>
                  M(
                    mix.map((r, j) =>
                      i === j ? { ...x, weight: +e.target.value } : r,
                    ),
                  )
                }
              />
            </label>
          ))}
          <button
            onClick={() =>
              task(async () =>
                R(await api(path + "/mix", { entries: mix, channel })),
              )
            }
          >
            Evaluate
          </button>
          <button
            onClick={() => {
              M([]);
              R(null);
            }}
          >
            Clear
          </button>
          {result && (
            <p>
              Floor {result.floor} / {result.pay.join(" · ")}
            </p>
          )}
          <Download name="lottery" data={{ entries: mix, channel }} />
        </section>
      )}
    </>
  );
}
function Theatre() {
  const dispatch = useDispatch(),
    { s, atlas, events, notes, bulletins } = useSelector((x) => x);
  const [role, R] = useState("keeper"),
    [password, P] = useState(""),
    [id, I] = useState("arch"),
    [token, T] = useState(""),
    [at, A] = useState(""),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [page, G] = useState("Dive"),
    [world, W] = useState(""),
    [channel, C] = useState("silent"),
    [note, N] = useState(""),
    [drafts, Q] = useState([]);
  const path = "api/dive/" + id;
  const keeper = role === "keeper";
  async function api(url, data) {
    const res = await fetch("/" + url, {
      method: data ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: data && JSON.stringify(data),
    });
    const json = await res.json();
    if (!res.ok) throw Error(json.message || res.status);
    return json;
  }
  async function task(fn) {
    B(true);
    E("");
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  async function refresh() {
    const [s, atlas] = await Promise.all([
      api(path + (at === "" ? "" : "?at=" + at)),
      api("api/atlas"),
    ]);
    const events =
      keeper || s.phase === "Published" ? await api(path + "/events") : [];
    const notes =
      s.phase === "Published" ? await api(path + "/notes") : { visible: [] };
    const bulletins = keeper ? await api(path + "/bulletins") : [];
    dispatch(slice.actions.load({ s, atlas, events, notes, bulletins }));
  }
  async function sync() {
    const list = (await pending()).filter(
      (x) => x.role === role && x.id === id,
    );
    for (const row of list) {
      await api(path + "/notes", row.payload);
      await remove(row.tag);
    }
    Q([]);
    await refresh();
  }
  async function annotate(text, op) {
    const tag = crypto.randomUUID(),
      seen = notes.visible.filter((n) => n.text === text).map((n) => n.tag);
    await enqueue({
      tag,
      id,
      role,
      payload: { tag, version: s.version, text, op, seen },
    });
    N("");
    Q((await pending()).filter((x) => x.role === role && x.id === id));
    if (navigator.onLine) await sync();
  }
  useEffect(() => {
    if (!token) return;
    task(refresh);
    const timer = setInterval(() => refresh().catch((e) => E(e.message)), 2400);
    const connect = () => task(sync);
    window.addEventListener("online", connect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", connect);
    };
  }, [token, at]);
  const command = (action, extra = {}) =>
    task(async () => {
      await api(path, {
        action,
        ...extra,
        key: crypto.randomUUID(),
        version: s.version,
      });
      await refresh();
    });
  const alert = <div role="alert">{error}</div>;
  if (!token)
    return (
      <main className="login">
        <b>MEMORY THEATRE / 01</b>
        <h1>Lucid</h1>
        <p>One city · two guides</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            task(async () => {
              T((await api("login", { name: role, password })).token);
              P("");
            });
          }}
        >
          <label>
            Seat
            <select value={role} onChange={(e) => R(e.target.value)}>
              {["keeper", "iris", "echo"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Passphrase
            <input
              type="password"
              value={password}
              onChange={(e) => P(e.target.value)}
              required
            />
          </label>
          <label>
            Dive
            <input required value={id} onChange={(e) => I(e.target.value)} />
          </label>
          <button>Enter theatre</button>
        </form>
        {alert}
      </main>
    );
  if (!s) return <main>Opening…{alert}</main>;
  return (
    <main>
      <header>
        <b>
          LUCID / {id} / {role}
        </b>
        <button onClick={() => location.reload()}>Exit</button>
      </header>
      <h1>{s.title}</h1>
      <div className="bar">
        <strong>
          {s.phase} · v{s.version}
        </strong>
        <span>{s.channel}</span>
        {(keeper || at !== "") && (
          <select
            aria-label="Version"
            value={at}
            onChange={(e) => A(e.target.value)}
          >
            <option value="">Live</option>
            {[0, ...events.map((e) => e.version)].map((x) => (
              <option key={x} value={x}>
                Version {x}
              </option>
            ))}
          </select>
        )}
      </div>
      <nav>
        {["Dive", "Laboratory", "Journal"].map((x) => (
          <button key={x} aria-current={page === x} onClick={() => G(x)}>
            {x}
          </button>
        ))}
        <button onClick={() => task(refresh)}>Refresh</button>
      </nav>
      {alert}
      {page === "Dive" && (
        <>
          <fieldset disabled={busy || at !== ""}>
            {s.phase === "Asleep" &&
              (keeper ? (
                <section>
                  <h2>Choose a memory</h2>
                  <label>
                    World
                    <select onChange={(e) => W(e.target.value)}>
                      {atlas.worlds.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.id} / {w.place}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Signal source
                    <select onChange={(e) => C(e.target.value)}>
                      {["silent", "iris", "echo"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    onClick={() =>
                      command("open", {
                        world: world || atlas.worlds[0].id,
                        channel,
                      })
                    }
                  >
                    Open dive
                  </button>
                </section>
              ) : (
                <p>Waiting for the keeper</p>
              ))}
            {s.signal && (
              <section>
                <h2>
                  {s.phase === "Awake"
                    ? "Waiting for publication"
                    : "Beat " + s.beat}
                </h2>
                <div className="columns">
                  <Wave bits={s.signal.prefix} label="Private signal" />
                  <Wave bits={s.signal.own} label="Your decisions" />
                </div>
                <p>Whisper · {s.signal.message}</p>
                {s.phase === "Dreaming" &&
                  (s.submitted ? (
                    <strong>Choice sealed</strong>
                  ) : (
                    [0, 1].map((bit) => (
                      <button
                        key={bit}
                        onClick={() => command("choose", { seat: role, bit })}
                      >
                        Choose {bit}
                      </button>
                    ))
                  ))}
              </section>
            )}
            {s.trace && (
              <section>
                <h2>
                  World {s.world} · {s.result.total} points
                </h2>
                <p>{s.result.broken ? "Fractured" : "Intact"}</p>
                {s.trace.map((f, i) => (
                  <div key={i}>
                    Beat {i + 1} / Iris {f.iris} / Echo {f.echo} /{" "}
                    {s.result.log[i].tile}
                  </div>
                ))}
                {s.phase === "Awake" && keeper && (
                  <button onClick={() => command("publish")}>
                    Publish memory
                  </button>
                )}
              </section>
            )}
          </fieldset>
        </>
      )}
      {page === "Laboratory" && (
        <Laboratory {...{ atlas, path, api, task, busy }} />
      )}
      {page === "Journal" && (
        <>
          <section>
            <h2>Record</h2>
            {events.length ? (
              <Download name={id} data={events} />
            ) : (
              <p>No public record available</p>
            )}
            {events.map((e) => (
              <div key={e.version}>
                <button onClick={() => A(String(e.version))}>
                  v{e.version}
                </button>{" "}
                {e.actor} / {e.command.action} {e.command.bit}
              </div>
            ))}
            {keeper && <p>Projections · {bulletins.length}</p>}
          </section>
          {s.phase === "Published" && (
            <section>
              <h2>Restoration notes</h2>
              <label>
                Note
                <input
                  value={note}
                  maxLength={90}
                  onChange={(e) => N(e.target.value)}
                />
              </label>
              <button
                disabled={!note.trim()}
                onClick={() => task(() => annotate(note, "add"))}
              >
                Add note
              </button>
              <button onClick={() => task(sync)}>Sync drafts</button>
              {drafts.map((r) => (
                <p key={r.tag}>Queued · {r.payload.text}</p>
              ))}
              {notes.visible.map((n) => (
                <p key={n.tag}>
                  v{n.version} · {n.text}{" "}
                  <button
                    onClick={() => task(() => annotate(n.text, "remove"))}
                  >
                    Remove
                  </button>
                </p>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <Theatre />
  </Provider>,
);
