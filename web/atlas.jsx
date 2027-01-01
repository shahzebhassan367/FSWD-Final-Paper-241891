import React, { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { api, loadAtlases, task } from "./store";
import { Download, Edition, Table } from "./parts";
export function AtlasPage() {
  const { atlas, session } = useSelector((s) => s),
    [source, S] = useState("");
  useEffect(() => void task(() => loadAtlases()), []);
  return (
    <>
      <h1>{atlas?.title ?? "Atlas"}</h1>
      <section>
        <Edition />
        {atlas && (
          <>
            <Table
              caption="Worlds"
              head={[
                "World",
                "Place",
                "Iris sees",
                "Echo hears",
                "Line",
                "Tiles by beat (00 01 10 11)",
              ]}
              rows={atlas.worlds.map((w) => [
                w.id,
                w.place,
                w.iris,
                w.echo,
                w.link,
                <code>{w.tiles.join("  ")}</code>,
              ])}
            />
            <p>
              Beat weights {atlas.weights.join(", ")}. The message leaves after
              beat {atlas.sendAfter}.
            </p>
            <p className="small">
              Revision <code>{atlas.revision}</code>{" "}
              <Download
                name="canonical-atlas"
                data={JSON.parse(atlas.canonical)}
              />
            </p>
          </>
        )}
      </section>
      {session.role === "keeper" && (
        <section>
          <h2>Add an atlas</h2>
          <label>
            Atlas file
            <input
              type="file"
              accept=".json,application/json"
              onChange={async (e) => S((await e.target.files[0]?.text()) ?? "")}
            />
          </label>
          <label>
            Atlas JSON
            <textarea
              rows="5"
              value={source}
              onChange={(e) => S(e.target.value)}
            />
          </label>
          <button
            disabled={!source}
            onClick={() =>
              task(async () =>
                loadAtlases((await api("api/atlases", { source })).id),
              )
            }
          >
            Validate and store
          </button>
        </section>
      )}
      <section>
        <h2>Legend</h2>
        <p>
          A resident's memory is a <b>world</b>. Shade or light (0/1) is the
          iris field, quiet or sound (0/1) is echo. Hold is choice 0 and release
          is 1. Read tile character 2 x Iris + Echo: + earns the beat weight, -
          earns nothing, X fractures the dream. Two misses in a row also
          fracture it. An underwater line is link "lost" and arrives as ?.
        </p>
      </section>
    </>
  );
}
