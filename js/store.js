// Armazenamento em IndexedDB: noites (com a série por minuto) e downloads brutos.
// Sobrevive a recarregar a página; uma noite com endedAt null está em andamento.

const DB_NAME = "persono-noite";
const VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("nights")) db.createObjectStore("nights", { keyPath: "id" });
      if (!db.objectStoreNames.contains("downloads")) {
        const s = db.createObjectStore("downloads", { keyPath: "id", autoIncrement: true });
        s.createIndex("nightId", "nightId");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // outra aba (ou versão nova) pediu para mudar o banco: solta a conexão
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function tx(store, mode, fn) {
  const db = await open();
  const t = db.transaction(store, mode);
  const result = await fn(t.objectStore(store));
  await new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return result;
}

export const saveNight = (night) => tx("nights", "readwrite", (s) => done(s.put(night)));
export const getNight = (id) => tx("nights", "readonly", (s) => done(s.get(id)));

export async function listNights() {
  const all = await tx("nights", "readonly", (s) => done(s.getAll()));
  return all.sort((a, b) => b.startedAt - a.startedAt);
}

export async function getActiveNight() {
  return (await listNights()).find((n) => !n.endedAt) ?? null;
}

export function addDownload(d) {
  const { id, ...rest } = d;
  return tx("downloads", "readwrite", (s) => done(s.add(rest)));
}

export async function getDownloads(nightId) {
  const all = await tx("downloads", "readonly", (s) => done(s.index("nightId").getAll(nightId)));
  return all.sort((a, b) => a.at - b.at);
}

export async function deleteNight(id) {
  const db = await open();
  const t = db.transaction(["nights", "downloads"], "readwrite");
  t.objectStore("nights").delete(id);
  const idx = t.objectStore("downloads").index("nightId");
  const keys = await done(idx.getAllKeys(id));
  for (const k of keys) t.objectStore("downloads").delete(k);
  await new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); });
}

// Pede ao navegador para não apagar os dados quando faltar espaço.
export async function persist() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}
