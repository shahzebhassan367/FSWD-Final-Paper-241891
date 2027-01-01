// Durable browser state: drafts (commands, notes) and authorised projections.
function database() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("lucid", 2);
    r.onupgradeneeded = () => {
      for (const n of [...r.result.objectStoreNames])
        r.result.deleteObjectStore(n);
      r.result.createObjectStore("drafts", { keyPath: "key" });
      r.result.createObjectStore("views", { keyPath: "id" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function transact(name, mode, fn) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = fn(tx.objectStore(name));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onabort = () => reject(tx.error);
  });
}
export const saveDraft = (row) =>
  transact("drafts", "readwrite", (s) => s.put(row));
export const dropDraft = (key) =>
  transact("drafts", "readwrite", (s) => s.delete(key));
export const draftsOf = async (role, dive) =>
  (await transact("drafts", "readonly", (s) => s.getAll())).filter(
    (d) => d.role === role && d.dive === dive,
  );
export const saveView = (role, dive, view) =>
  transact("views", "readwrite", (s) => s.put({ id: role + "/" + dive, view }));
export const loadView = async (role, dive) =>
  (await transact("views", "readonly", (s) => s.get(role + "/" + dive)))?.view;
