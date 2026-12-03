import type { Alert, Mode, Sample, SessionSummary } from './core/analyzer';
import type { ExprEvent } from './core/events';
import type { Config } from './core/config';

export interface SessionRecord {
  id: string;
  patientId: string;
  mode: Mode;
  source: 'camera' | 'video' | 'image' | 'demo';
  consent: { analysis: boolean; research: boolean; signedBy: string };
  startedAt: string;
  durationSec: number;
  models: { landmarker: string; emotion: string; app: string };
  config: Config;
  summary: SessionSummary;
  samples: Sample[];
  events: (ExprEvent & { clinicianLabel?: string; confirmed?: boolean })[];
  alerts: Alert[];
  protocol?: unknown;
  notes: string;
  audit: { t: string; action: string }[];
}

const DB = 'faceaffect-med';
const STORE = 'sessions';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: 'id' });
        s.createIndex('patientId', 'patientId');
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export const saveSession = (s: SessionRecord) => tx('readwrite', (st) => st.put(s));
export const getSession = (id: string) => tx<SessionRecord | undefined>('readonly', (st) => st.get(id));
export const deleteSession = (id: string) => tx('readwrite', (st) => st.delete(id));
export async function listSessions(): Promise<SessionRecord[]> {
  const all = await tx<SessionRecord[]>('readonly', (st) => st.getAll());
  return all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function audit(s: SessionRecord, action: string) {
  s.audit.push({ t: new Date().toISOString(), action });
}

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
