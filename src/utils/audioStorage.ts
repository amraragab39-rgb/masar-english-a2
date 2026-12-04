const DB_NAME = 'masar_audio_clips_v1';
const DB_VERSION = 1;
const STORE_NAME = 'clips';

export interface StoredAudioClip {
  id: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  duration?: number;
  savedAt: number;
}

export interface SaveAudioClipResult {
  ok: boolean;
  reason?: 'unsupported' | 'quota' | 'error';
}

export function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
  } catch {
    return false;
  }
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    let request: IDBOpenDBRequest;
    try {
      request = window.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };

    request.onblocked = () => {
      reject(new Error('IndexedDB open blocked'));
    };
  });
}

function classifyError(err: unknown): 'quota' | 'error' {
  if (err && typeof err === 'object') {
    const name = 'name' in err ? String((err as { name?: unknown }).name ?? '') : '';
    const message = 'message' in err ? String((err as { message?: unknown }).message ?? '') : '';
    if (
      name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      /quota/i.test(message)
    ) {
      return 'quota';
    }
  }
  return 'error';
}

export async function saveStoredAudioClip(input: {
  id: string;
  blob: Blob;
  mimeType: string;
  fileName: string;
  duration?: number;
}): Promise<SaveAudioClipResult> {
  if (!isIndexedDbAvailable()) {
    return { ok: false, reason: 'unsupported' };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openAudioDb();
    const record: StoredAudioClip = {
      id: input.id,
      blob: input.blob,
      mimeType: input.mimeType || input.blob.type || 'audio/mpeg',
      fileName: input.fileName,
      duration: input.duration,
      savedAt: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });

    return { ok: true };
  } catch (err) {
    return { ok: false, reason: classifyError(err) };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export async function getStoredAudioClip(id: string): Promise<StoredAudioClip | null> {
  if (!id || !isIndexedDbAvailable()) {
    return null;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openAudioDb();
    return await new Promise<StoredAudioClip | null>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const result = req.result as StoredAudioClip | undefined;
        if (result && result.blob instanceof Blob) {
          resolve(result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read clip'));
    });
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export async function deleteStoredAudioClip(id: string): Promise<void> {
  if (!id || !isIndexedDbAvailable()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete clip'));
      tx.onabort = () => reject(tx.error ?? new Error('Delete transaction aborted'));
    });
  } catch {
    // Graceful no-op if IndexedDB is unavailable or blocked
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export async function listStoredAudioClipIds(): Promise<Set<string>> {
  if (!isIndexedDbAvailable()) {
    return new Set();
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openAudioDb();
    return await new Promise<Set<string>>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : [];
        resolve(new Set(keys.map((key) => String(key))));
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to list clip keys'));
    });
  } catch {
    return new Set();
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
