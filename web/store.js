import { configureStore, createSlice } from "@reduxjs/toolkit";
import { draftsOf, loadView, saveDraft, saveView } from "./queue";
const kept = JSON.parse(sessionStorage.getItem("lucid") || "null");
const slice = createSlice({
  name: "theatre",
  initialState: {
    session: kept,
    dive: sessionStorage.getItem("dive") || "arch",
    view: null,
    line: "connecting", // live | offline | connecting | expired
    drafts: [],
    error: "",
    busy: false,
    editions: [],
    rev: "",
    atlas: null,
  },
  reducers: {
    set: (s, a) => ({ ...s, ...a.payload }),
  },
});
export const store = configureStore({ reducer: slice.reducer });
export const set = (x) => store.dispatch(slice.actions.set(x));
const now = () => store.getState();

function remember(session) {
  if (session) sessionStorage.setItem("lucid", JSON.stringify(session));
  else sessionStorage.removeItem("lucid");
  set({ session });
}
class Offline extends Error {}
async function raw(path, body, token) {
  try {
    return await fetch("/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Offline("The theatre cannot be reached");
  }
}
let renewing = null;
function renew() {
  renewing ??= (async () => {
    const r = await raw("refresh", { refresh: now().session?.refresh ?? "" });
    if (r.status >= 500) throw new Offline("The theatre cannot be reached");
    if (!r.ok) {
      set({ line: "expired" });
      throw Error("Session expired. Sign in again; your draft is kept.");
    }
    remember(await r.json());
  })().finally(() => (renewing = null));
  return renewing;
}
export async function api(path, body) {
  let r = await raw(path, body, now().session?.token);
  if (r.status === 401) {
    await renew();
    r = await raw(path, body, now().session?.token);
  }
  if (r.status >= 502) throw new Offline("The theatre cannot be reached");
  const json = await r.json();
  if (!r.ok)
    throw Object.assign(Error([json.message].flat().join("; ")), {
      status: r.status,
    });
  return json;
}
export async function task(fn) {
  set({ busy: true, error: "" });
  try {
    return await fn();
  } catch (e) {
    set({ error: e.message });
  } finally {
    set({ busy: false });
  }
}
export async function signIn(name, password, dive) {
  const r = await raw("login", { name, password });
  if (!r.ok) throw Error("Invalid credentials");
  sessionStorage.setItem("dive", dive);
  set({ dive, view: null, line: "connecting" });
  remember(await r.json());
}
export async function signOut() {
  await api("logout", {}).catch(() => {});
  remember(null);
  set({ view: null, drafts: [] });
}
export const divePath = (rest = "") => `api/dive/${now().dive}${rest}`;
export async function loadAtlases(rev) {
  const editions = await api("api/atlases");
  const id = rev || now().rev || (await api("api/atlas")).revision;
  set({ editions, rev: id, atlas: await api("api/atlases/" + id) });
}
// ---- drafts: drafted -> sealed -> resolved, or superseded / rejected ----
async function refreshDrafts() {
  const { session, dive } = now();
  if (session) set({ drafts: await draftsOf(session.role, dive) });
}
const mark = async (d, state, why = "") => {
  await saveDraft({ ...d, state, why });
  await refreshDrafts();
};
async function accept(view) {
  const { session, dive } = now();
  set({ view });
  await saveView(session.role, dive, view);
  const over = view.phase === "Awake" || view.phase === "Published";
  for (const d of await draftsOf(session.role, dive))
    if (
      d.kind === "choice" &&
      d.state === "sealed" &&
      (over || view.beat > d.beat)
    )
      await saveDraft({ ...d, state: "resolved" });
  await refreshDrafts();
}
export async function refresh() {
  await accept(await api(divePath()));
}
async function submitChoice(d) {
  try {
    if (d.attempted) {
      // Was the acknowledgement lost, or was the choice never received?
      const r = await api(divePath("/receipt/" + d.key));
      if (r.state === "received")
        return mark(d, "sealed", "Recovered: the theatre already had it");
    }
    const v = await api(divePath());
    if (v.phase !== "Dreaming" || v.beat !== d.beat || v.submitted)
      return mark(d, "superseded", "This beat already has an accepted choice");
    d = { ...d, attempted: true };
    await saveDraft(d);
    await api(divePath(), {
      key: d.key,
      action: "choose",
      seat: d.role,
      beat: d.beat,
      bit: d.bit,
    });
    await mark(d, "sealed");
  } catch (e) {
    if (e instanceof Offline || !e.status)
      return mark(d, "drafted", "Waiting for a connection");
    await mark(d, "rejected", e.message);
  }
}
export async function choose(bit) {
  const { session, dive, view } = now();
  const d = {
    key: crypto.randomUUID(),
    kind: "choice",
    role: session.role,
    dive,
    beat: view.beat,
    bit,
    state: "drafted",
  };
  await saveDraft(d);
  await flush();
}
let flushing = null;
export function flush() {
  flushing ??= (async () => {
    const { session, dive } = now();
    if (!session) return;
    for (const d of await draftsOf(session.role, dive)) {
      if (d.state !== "drafted") continue;
      if (d.kind === "choice") await submitChoice(d);
      else
        try {
          await api(divePath("/notes"), d.note);
          await mark(d, "sealed");
        } catch (e) {
          if (e.status) await mark(d, "rejected", e.message);
        }
    }
    await refreshDrafts();
    await refresh().catch(() => {});
  })().finally(() => (flushing = null));
  return flushing;
}
export async function annotate(beat, text, op, seen) {
  const { session, dive } = now(),
    tag = crypto.randomUUID();
  await saveDraft({
    key: tag,
    kind: "note",
    role: session.role,
    dive,
    state: "drafted",
    note: { tag, beat, text: text.trim(), op, seen },
  });
  await flush();
}
// ---- live line: authenticated event stream with a resume cursor ----
export function follow() {
  let stop = false,
    cursor = "",
    abort = new AbortController();
  (async () => {
    const { session, dive } = now();
    const old = await loadView(session.role, dive);
    if (old && !now().view) set({ view: old });
    await refreshDrafts();
    while (!stop) {
      try {
        await flush();
        await refresh();
        const r = await fetch(
          "/" + divePath("/feed?after=" + encodeURIComponent(cursor)),
          {
            headers: { Authorization: "Bearer " + now().session.token },
            signal: abort.signal,
          },
        );
        if (!r.ok) throw Error("closed");
        set({ line: "live" });
        const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += value;
          const parts = text.split("\n\n");
          text = parts.pop();
          for (const p of parts) {
            const id = /^id: (.*)$/m.exec(p)?.[1],
              data = /^data: (.*)$/m.exec(p)?.[1];
            if (!data) continue;
            cursor = id;
            await accept(JSON.parse(data));
          }
        }
      } catch {
        if (stop) return;
        if (now().line === "expired") return;
        set({ line: "offline" });
      }
      await new Promise((r) => setTimeout(r, 900));
    }
  })();
  return () => {
    stop = true;
    abort.abort();
  };
}
