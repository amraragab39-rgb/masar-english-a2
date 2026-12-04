const DB_NAME = 'masar_tts_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'tts_clips';
const MAX_CACHED_CLIPS = 200;

export interface CachedTtsClip {
  key: string; // text + voice + model
  voiceTextKey: string; // voice + normalized text (for fast lookup when model matches or cold boot)
  blob: Blob;
  mimeType: string;
  voice: string;
  model: string;
  text: string;
  createdAt: number;
  lastUsedAt: number;
}

function isIndexedDbAvailable(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.indexedDB !== 'undefined' &&
      window.indexedDB !== null
    );
  } catch {
    return false;
  }
}

export function normalizeTtsCacheText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function buildTtsCacheKey(text: string, voice: string, model: string): string {
  const normText = normalizeTtsCacheText(text);
  return `v1|${voice.trim().toLowerCase()}|${model.trim().toLowerCase()}|${normText}`;
}

export function buildTtsVoiceTextKey(text: string, voice: string): string {
  const normText = normalizeTtsCacheText(text);
  return `v1|${voice.trim().toLowerCase()}|${normText}`;
}

function openTtsCacheDb(): Promise<IDBDatabase> {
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
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('byVoiceText', 'voiceTextKey', { unique: false });
        store.createIndex('byLastUsedAt', 'lastUsedAt', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open TTS cache DB'));
    request.onblocked = () => reject(new Error('TTS cache DB blocked'));
  });
}

function closeDbQuietly(db: IDBDatabase | null): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // Ignore close errors
  }
}

/**
 * Looks up a cached TTS clip by (text, voice, model).
 * If preferredModel is provided, checks exact (text + voice + model) first;
 * if no preferredModel is known yet, checks the most recently used clip matching (text + voice).
 */
export async function getCachedTtsClip(
  text: string,
  voice: string,
  preferredModel?: string | null
): Promise<CachedTtsClip | null> {
  const normText = normalizeTtsCacheText(text);
  if (!normText || !isIndexedDbAvailable()) return null;

  let db: IDBDatabase | null = null;
  try {
    db = await openTtsCacheDb();

    const record = await new Promise<CachedTtsClip | null>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const touchAndResolve = (found: CachedTtsClip | null) => {
        if (found && found.blob instanceof Blob && found.blob.size > 0) {
          const updated: CachedTtsClip = { ...found, lastUsedAt: Date.now() };
          try {
            store.put(updated);
          } catch {
            // Non-fatal touch failure
          }
          resolve(updated);
        } else {
          resolve(null);
        }
      };

      if (preferredModel) {
        const exactKey = buildTtsCacheKey(normText, voice, preferredModel);
        const exactReq = store.get(exactKey);
        exactReq.onsuccess = () => {
          const res = exactReq.result as CachedTtsClip | undefined;
          if (res && res.blob instanceof Blob && res.blob.size > 0) {
            touchAndResolve(res);
            return;
          }
          // Fallback: if model wasn't pinned yet or switched from a previous verified model, check byVoiceText
          const idx = store.index('byVoiceText');
          const allReq = idx.getAll(buildTtsVoiceTextKey(normText, voice));
          allReq.onsuccess = () => {
            const list = (Array.isArray(allReq.result) ? allReq.result : []) as CachedTtsClip[];
            const best = list
              .filter((c) => c && c.blob instanceof Blob && c.blob.size > 0)
              .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
            touchAndResolve(best ?? null);
          };
          allReq.onerror = () => resolve(null);
        };
        exactReq.onerror = () => reject(exactReq.error ?? new Error('Cache read failed'));
      } else {
        const idx = store.index('byVoiceText');
        const allReq = idx.getAll(buildTtsVoiceTextKey(normText, voice));
        allReq.onsuccess = () => {
          const list = (Array.isArray(allReq.result) ? allReq.result : []) as CachedTtsClip[];
          const best = list
            .filter((c) => c && c.blob instanceof Blob && c.blob.size > 0)
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
          touchAndResolve(best ?? null);
        };
        allReq.onerror = () => reject(allReq.error ?? new Error('Cache index read failed'));
      }
    });

    return record;
  } catch {
    return null;
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Stores a generated TTS clip keyed by (text + voice + model) and enforces the ~200-clip LRU limit.
 */
export async function saveCachedTtsClip(input: {
  text: string;
  voice: string;
  model: string;
  blob: Blob;
  mimeType: string;
}): Promise<void> {
  const normText = normalizeTtsCacheText(input.text);
  if (!normText || !(input.blob instanceof Blob) || input.blob.size === 0 || !isIndexedDbAvailable()) {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openTtsCacheDb();
    const now = Date.now();
    const record: CachedTtsClip = {
      key: buildTtsCacheKey(normText, input.voice, input.model),
      voiceTextKey: buildTtsVoiceTextKey(normText, input.voice),
      blob: input.blob,
      mimeType: input.mimeType || input.blob.type || 'audio/wav',
      voice: input.voice,
      model: input.model,
      text: normText,
      createdAt: now,
      lastUsedAt: now,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);

      // Evict oldest clips if cache exceeds MAX_CACHED_CLIPS
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total > MAX_CACHED_CLIPS) {
          let toDelete = total - MAX_CACHED_CLIPS;
          const idx = store.index('byLastUsedAt');
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete -= 1;
              cursor.continue();
            }
          };
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save TTS cache clip'));
      tx.onabort = () => reject(tx.error ?? new Error('TTS cache transaction aborted'));
    });
  } catch {
    // Graceful no-op if quota exceeded or IndexedDB unavailable
  } finally {
    closeDbQuietly(db);
  }
}

export async function getCachedTtsCount(): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  let db: IDBDatabase | null = null;
  try {
    db = await openTtsCacheDb();
    return await new Promise<number>((resolve) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0);
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  } finally {
    closeDbQuietly(db);
  }
}
