function database() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("lucid", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("pending", { keyPath: "tag" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function transact(fn) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("pending", "readwrite");
    const req = fn(tx.objectStore("pending"));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onabort = () => reject(tx.error);
  });
}
export const enqueue = (row) => transact((s) => s.put(row));
export const remove = (tag) => transact((s) => s.delete(tag));
export const pending = () => transact((s) => s.getAll());
