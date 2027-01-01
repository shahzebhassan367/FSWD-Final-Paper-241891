import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { api, loadAtlases, task } from "./store";
import { Channel, Download, Edition, Table, Trace } from "./parts";
function Run({ plan, pick }) {
  const r = plan.leaders[pick.p].rows[pick.w];
  const keys = r.trace.map((_, t) => ({
    iris: r.keys[2 * t],
    echo: r.keys[2 * t + 1],
  }));
  return (
    <section aria-live="polite">
      <h2>
        Policy {pick.p + 1} in world {r.world}: {r.total} points
      </h2>
      <Trace log={r.log} trace={r.trace} keys={keys} />
    </section>
  );
}
function Compare({ plan, pair, P }) {
  return (
    <section>
      <h2>Compare two policies</h2>
      <div className="pair">
        {[0, 1].map((side) => {
          const p = plan.leaders[pair[side]],
            other = plan.leaders[pair[1 - side]];
          return (
            <div key={side}>
              <label>
                Policy {side ? "B" : "A"}
                <select
                  value={pair[side]}
                  onChange={(e) =>
                    P(
                      side
                        ? [pair[0], +e.target.value]
                        : [+e.target.value, pair[1]],
                    )
                  }
                >
                  {plan.leaders.map((_, i) => (
                    <option key={i} value={i}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Floor {p.floor}, scores {p.pay.join(", ")}
              </p>
              <ul className="rows">
                {Object.keys(p.policy)
                  .sort()
                  .map((k) => (
                    <li
                      key={k}
                      className={
                        other.policy[k] !== p.policy[k] ? "differs" : ""
                      }
                    >
                      <code>
                        {k}={p.policy[k]}
                      </code>
                      {other.policy[k] === undefined
                        ? " only here"
                        : other.policy[k] !== p.policy[k]
                          ? " differs"
                          : ""}
                    </li>
                  ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
export function LabPage() {
  const { rev, atlas, busy, session } = useSelector((s) => s),
    [channel, C] = useState("silent"),
    [sequence, Q] = useState(0),
    [plan, L] = useState(null),
    [pick, K] = useState(null),
    [pair, P] = useState([0, 0]),
    [all, A] = useState(false),
    [keeper, E] = useState(null);
  useEffect(() => void task(() => loadAtlases()), []);
  useEffect(() => {
    L(null);
    K(null);
    E(null);
  }, [rev, channel, sequence]);
  const shown = plan ? (all ? plan.leaders : plan.leaders.slice(0, 12)) : [];
  return (
    <>
      <h1>Policy lab</h1>
      <section>
        <Edition />
        <Channel value={channel} onChange={C} />
        <label>
          Archive sequence (0 is the original atlas)
          <input
            type="number"
            min="0"
            value={sequence}
            onChange={(e) => Q(Math.max(0, +e.target.value))}
          />
        </label>
        <button
          disabled={busy || !rev}
          onClick={() =>
            task(async () => {
              const r = await api(
                `api/atlases/${rev}/search?channel=${channel}&sequence=${sequence}`,
              );
              L(r);
              P([0, Math.min(1, r.leaders.length - 1)]);
            })
          }
        >
          Search policies
        </button>
        {session.role === "keeper" && (
          <button
            disabled={busy || !rev}
            onClick={() =>
              task(async () =>
                E(await api(`api/atlases/${rev}/keeper?channel=${channel}`)),
              )
            }
          >
            Keeper comparison
          </button>
        )}
      </section>
      {keeper && (
        <section>
          <h2>Keeper's advantage: {keeper.value ?? "no intact plan"}</h2>
          <Table
            caption="Best intact run when the world is known"
            head={["World", "Score", "Pairs"]}
            rows={keeper.rows.map((r) => [
              r.world,
              r.score ?? "no intact path",
              r.trace.map((f) => "" + f.iris + f.echo).join(" "),
            ])}
          />
          {keeper.violation ? (
            <p>
              Guides cannot follow this plan: history{" "}
              <code>{keeper.violation.key}</code> needs{" "}
              {keeper.violation.first.bit} in world{" "}
              {keeper.violation.first.world} and {keeper.violation.second.bit}{" "}
              in world {keeper.violation.second.world}.
            </p>
          ) : (
            <p>This plan can be followed locally.</p>
          )}
        </section>
      )}
      {plan && (
        <section>
          <h2>{plan.verdict}</h2>
          <p>
            {plan.count} distinct safe vectors, {plan.explored} assignments
            explored, {plan.excluded} excluded by a fracture.
            {plan.floor !== null &&
              ` Best pure floor ${plan.floor} at ${plan.floorWorlds.join(", ")}.`}
          </p>
          {plan.floor !== null && (
            <>
              <Table
                caption="Policies against worlds. Select a score to see its run."
                head={[
                  "Policy",
                  "Floor",
                  "Sum",
                  ...atlas.worlds.map((w) => w.id),
                ]}
                rows={shown.map((l, p) => [
                  p + 1,
                  l.floor,
                  l.sum,
                  ...l.pay.map((n, w) => (
                    <button
                      className="cell"
                      aria-pressed={pick?.p === p && pick?.w === w}
                      aria-label={`Policy ${p + 1}, world ${atlas.worlds[w].id}, score ${n}`}
                      onClick={() => K({ p, w })}
                    >
                      {n}
                    </button>
                  )),
                ])}
              />
              {plan.leaders.length > 12 && (
                <button onClick={() => A(!all)}>
                  {all ? "Show first 12" : `Show all ${plan.leaders.length}`}
                </button>
              )}
              <Download name="policies" data={plan} />
            </>
          )}
        </section>
      )}
      {plan && pick && <Run plan={plan} pick={pick} />}
      {plan?.leaders.length > 0 && <Compare plan={plan} pair={pair} P={P} />}
      {plan?.maps.length > 0 && (
        <section>
          <h2>Information map for policy 1</h2>
          <p>
            Each row is one world joining two local histories. A seat picks one
            bit per history, because worlds that share a history look the same
            to it.
          </p>
          {plan.maps.map((m) => (
            <Table
              key={m.beat}
              caption={"Beat " + m.beat}
              head={[
                "World",
                "Iris history",
                "Echo history",
                "Pairs that stay intact",
              ]}
              rows={m.edges.map((e) => [
                e.world,
                <span>
                  <code>{e.iris}</code>{" "}
                  {m.iris[e.iris].length > 1 &&
                    `(shared: ${m.iris[e.iris].join("")})`}
                </span>,
                <span>
                  <code>{e.echo}</code>{" "}
                  {m.echo[e.echo].length > 1 &&
                    `(shared: ${m.echo[e.echo].join("")})`}
                </span>,
                e.intact.join(" ") || "none",
              ])}
            />
          ))}
        </section>
      )}
    </>
  );
}
export function CertificatesPage() {
  const { rev, atlas, busy, session } = useSelector((s) => s),
    [list, L] = useState([]),
    [open, O] = useState(null);
  const load = async () => {
    await loadAtlases();
    L(await api("api/certificates"));
  };
  useEffect(() => void task(load), []);
  const mine = list.filter((c) => c.atlas === rev),
    at = (channel, amended) =>
      mine.find((c) => c.channel === channel && c.amended === amended);
  const body = list.find((c) => c.id === open)?.body;
  return (
    <>
      <h1>Certificates</h1>
      <section>
        <Edition />
        <Table
          caption="Guaranteed value, exact"
          head={[
            "Mode",
            "Best pure floor",
            "Shared lottery",
            "With one more lost line",
            "",
          ]}
          rows={["silent", "iris", "echo"].map((c) => [
            c,
            at(c, false)?.body.pureFloor ?? "-",
            at(c, false) ? (
              <button className="cell" onClick={() => O(at(c, false).id)}>
                {at(c, false).body.value ?? "none"}
              </button>
            ) : (
              "-"
            ),
            at(c, true) ? (
              <button className="cell" onClick={() => O(at(c, true).id)}>
                {at(c, true).body.value ?? "none"}
              </button>
            ) : (
              "-"
            ),
            session.role === "keeper" && (
              <button
                disabled={busy}
                onClick={() =>
                  task(async () => {
                    await api("api/certificates", { atlas: rev, channel: c });
                    await api("api/certificates", {
                      atlas: rev,
                      channel: c,
                      amended: true,
                    });
                    await load();
                  })
                }
              >
                Certify {c}
              </button>
            ),
          ])}
        />
      </section>
      {body && (
        <section>
          <h2>
            {body.channel}
            {body.amended ? ", amended" : ""}: {body.value ?? "No safe policy"}
          </h2>
          <p>
            In advance, every resident can expect at least {body.value} on
            average. One performance may score less: the guarantee is about the
            draw, not about a single ticket. {body.upperBound?.statement}
          </p>
          <Table
            caption="Lottery"
            head={[
              "Entry",
              "Tickets",
              "Probability",
              ...body.cases.map(
                (c) => c.world + (body.amended ? "/" + c.link : ""),
              ),
            ]}
            rows={[
              ...body.entries.map((e, i) => [
                i + 1,
                e.weight,
                e.probability,
                ...e.pay,
              ]),
              ...(body.expectations
                ? [
                    ["Expected", "", "", ...body.expectations],
                    ["q", "", "", ...body.q],
                  ]
                : []),
            ]}
          />
          <Download name={`certificate-${body.channel}`} data={body} />{" "}
          {atlas && (
            <Download name="atlas" data={JSON.parse(atlas.canonical)} />
          )}
        </section>
      )}
    </>
  );
}
