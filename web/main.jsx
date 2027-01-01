import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider, useSelector } from "react-redux";
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Route,
  Routes,
} from "react-router-dom";
import { follow, set, signIn, signOut, store, task } from "./store";
import { AtlasPage } from "./atlas";
import { TheatrePage } from "./theatre";
import { LabPage, CertificatesPage } from "./lab";
import { ArchivePage } from "./archive";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";
function SignIn() {
  const { error, dive, busy } = useSelector((s) => s);
  const [f, F] = useState({ role: "keeper", password: "", dive });
  const on = (k) => (e) => F({ ...f, [k]: e.target.value });
  return (
    <main className="login">
      <b>MEMORY THEATRE</b>
      <h1>Lucid</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          task(() => signIn(f.role, f.password, f.dive));
        }}
      >
        <label>
          Seat
          <select value={f.role} onChange={on("role")}>
            {["keeper", "iris", "echo"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Passphrase
          <input
            type="password"
            autoComplete="current-password"
            required
            value={f.password}
            onChange={on("password")}
          />
        </label>
        <label>
          Dive
          <input
            required
            pattern="[a-z0-9\-]{1,40}"
            title="1 to 40 lowercase letters, digits or hyphens"
            value={f.dive}
            onChange={on("dive")}
          />
        </label>
        <button disabled={busy}>Enter theatre</button>
      </form>
      <div role="alert">{error}</div>
    </main>
  );
}
function Shell() {
  const { session, dive, line, error, view } = useSelector((s) => s);
  useEffect(
    () => (session ? follow() : undefined),
    [session?.role, dive, line === "expired"],
  );
  if (!session || line === "expired")
    return (
      <>
        {line === "expired" && (
          <p role="status" className="notice">
            Your session expired. Sign in to the same seat and dive to continue.
            Drafted choices are still on this device.
          </p>
        )}
        <SignIn />
      </>
    );
  return (
    <main>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header>
        <b>
          LUCID / {dive} / {session.role}
        </b>
        <span role="status">
          {line === "live"
            ? "Connected"
            : "Offline: showing your last permitted view"}
        </span>
        <button onClick={() => task(signOut)}>Sign out</button>
      </header>
      <nav aria-label="Sections">
        {[
          ["atlas", "Atlas"],
          ["theatre", "Theatre"],
          ["lab", "Policy lab"],
          ["certificates", "Certificates"],
          ["archive", "Archive"],
        ].map(([to, name]) => (
          <NavLink key={to} to={"/" + to} onClick={() => set({ error: "" })}>
            {name}
          </NavLink>
        ))}
      </nav>
      <div role="alert">{error}</div>
      <div id="content">
        <Routes>
          <Route path="/atlas" element={<AtlasPage />} />
          <Route path="/theatre" element={<TheatrePage key={view?.phase} />} />
          <Route path="/lab" element={<LabPage />} />
          <Route path="/certificates" element={<CertificatesPage />} />
          <Route path="/archive" element={<ArchivePage />} />
          <Route path="*" element={<Navigate to="/theatre" replace />} />
        </Routes>
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <BrowserRouter>
      <Shell />
    </BrowserRouter>
  </Provider>,
);
