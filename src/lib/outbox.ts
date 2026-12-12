/**
 * Owner OUTBOX: actions pressed while the internet is down are saved on the device
 * (IndexedDB, survives a refresh or a closed tab) and sent in the same order later.
 *
 * Each action has a client_action_id. The database remembers ids it has applied
 * (processed_actions), so sending the same action twice never applies it twice.
 */
import { isNetworkError } from './net';

export type OutboxKind =
  | 'decide_order'
  | 'decide_cancel'
  | 'block_device'
  | 'set_table_open'
  | 'mark_item'
  | 'add_discount'
  | 'remove_discount'
  | 'mark_paid'
  | 'undo_payment'
  | 'close_unpaid'
  | 'move_to_counter'
  | 'move_table'
  | 'reopen_bill'
  | 'service_request';

export interface OutboxAction {
  id: string; // client_action_id (uuid)
  userId: string; // only the person who pressed it can send it
  kind: OutboxKind;
  args: Record<string, unknown>;
  targetId: string; // order id or table id, so screens can show "waiting to sync" on it
  label: string; // short text for the owner, e.g. "Accept · Table 4 · Round 2"
  createdAt: number;
  status: 'waiting' | 'failed';
  error?: string;
}

export interface OutboxStore {
  all(): Promise<OutboxAction[]>;
  put(a: OutboxAction): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Sends one action. Resolve 'ok', or { failed } when the server refused it. Throw on network errors. */
export type OutboxSender = (a: OutboxAction) => Promise<'ok' | { failed: string }>;

// ---------------- storage ----------------
export function memoryStore(): OutboxStore {
  const rows = new Map<string, OutboxAction>();
  return {
    all: async () => [...rows.values()].map((r) => ({ ...r })),
    put: async (a) => void rows.set(a.id, { ...a }),
    remove: async (id) => void rows.delete(id),
  };
}

const DB_NAME = 'table-order';
const STORE = 'outbox';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
      }),
  );
}

export function indexedDbStore(): OutboxStore {
  if (typeof indexedDB === 'undefined') return memoryStore();
  return {
    all: () => tx('readonly', (s) => s.getAll() as IDBRequest<OutboxAction[]>),
    put: (a) => tx('readwrite', (s) => s.put(a)).then(() => undefined),
    remove: (id) => tx('readwrite', (s) => s.delete(id)).then(() => undefined),
  };
}

// ---------------- the queue ----------------
export class Outbox {
  private items: OutboxAction[] = [];
  private listeners = new Set<() => void>();
  private flushing: Promise<void> | null = null;
  private loaded: Promise<void>;
  private store: OutboxStore;

  constructor(store: OutboxStore) {
    this.store = store;
    this.loaded = store
      .all()
      .then((rows) => {
        this.items = rows.sort((a, b) => a.createdAt - b.createdAt);
        this.emit();
      })
      .catch(() => undefined);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  snapshot = () => this.items;
  private emit() {
    this.items = [...this.items];
    this.listeners.forEach((l) => l());
  }

  ready() {
    return this.loaded;
  }

  async add(a: Omit<OutboxAction, 'createdAt' | 'status'>): Promise<OutboxAction> {
    await this.loaded;
    const row: OutboxAction = {
      ...a,
      createdAt: Math.max(Date.now(), (this.items.at(-1)?.createdAt ?? 0) + 1),
      status: 'waiting',
    };
    await this.store.put(row); // saved on the device BEFORE anything else happens
    this.items.push(row);
    this.emit();
    return row;
  }

  async dismiss(id: string) {
    await this.store.remove(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.emit();
  }

  /**
   * Sends waiting actions of this user, oldest first. Stops at the first network
   * error (keeps the order). A refused action moves to "Could not sync" and the
   * queue continues with the next one.
   */
  flush(userId: string, send: OutboxSender): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      await this.loaded;
      for (const a of [...this.items]) {
        if (a.status !== 'waiting' || a.userId !== userId) continue;
        let result: 'ok' | { failed: string };
        try {
          result = await send(a);
        } catch (e) {
          if (isNetworkError(e)) break;
          result = { failed: e instanceof Error ? e.message : String(e) };
        }
        if (result === 'ok') {
          await this.store.remove(a.id);
          this.items = this.items.filter((i) => i.id !== a.id);
        } else {
          const failed: OutboxAction = { ...a, status: 'failed', error: result.failed };
          await this.store.put(failed);
          this.items = this.items.map((i) => (i.id === a.id ? failed : i));
        }
        this.emit();
      }
    })().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }
}

let shared: Outbox | null = null;
export function ownerOutbox(): Outbox {
  if (!shared) shared = new Outbox(indexedDbStore());
  return shared;
}
