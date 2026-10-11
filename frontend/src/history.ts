import type { PageSummary, Recommendation } from "../../shared/protocol";

export interface Clause {
  index: number;
  text: string;
}

export interface AuditSummary {
  verdict: string;
  recommendations: Recommendation[];
}

/** A finished audit as kept in the browser, audio included, so it replays instantly. */
export interface SavedAudit {
  id: string;
  url: string;
  createdAt: number;
  voice: string;
  page: PageSummary;
  clauses: Clause[];
  summary: AuditSummary | null;
  audio: Array<{ index: number; wav: Uint8Array }>;
}

export type SavedAuditMeta = Omit<SavedAudit, "audio" | "clauses">;

const DB_NAME = "pitch-pulse";
const STORE = "audits";
const MAX_SAVED = 12;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("createdAt", "createdAt");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** All saved audits, newest first, without the heavy audio/transcript fields. */
export async function listAudits(): Promise<SavedAuditMeta[]> {
  try {
    const db = await openDb();
    const all = await done(db.transaction(STORE).objectStore(STORE).getAll() as IDBRequest<SavedAudit[]>);
    return all
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ audio: _audio, clauses: _clauses, ...meta }) => meta);
  } catch {
    return []; // private mode or storage disabled: history is a convenience
  }
}

export async function getAudit(id: string): Promise<SavedAudit | undefined> {
  const db = await openDb();
  return done(db.transaction(STORE).objectStore(STORE).get(id) as IDBRequest<SavedAudit | undefined>);
}

export async function saveAudit(audit: SavedAudit): Promise<void> {
  try {
    const db = await openDb();
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    await done(store.put(audit));
    const keys = (await listAudits()).slice(MAX_SAVED).map((a) => a.id);
    if (keys.length) {
      const tx = db.transaction(STORE, "readwrite").objectStore(STORE);
      await Promise.all(keys.map((k) => done(tx.delete(k))));
    }
  } catch (error) {
    console.warn("Could not save audit to history", error);
  }
}

export async function deleteAudit(id: string): Promise<void> {
  const db = await openDb();
  await done(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
}
