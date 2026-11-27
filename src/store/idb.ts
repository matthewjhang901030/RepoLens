import type { CodeChunk, StorageStats, StoredFile } from '../types/repolens';
import { buildStoredFile, chunkCodeFile } from '../rag/chunker';

const DB_NAME = 'repolens-workspace-db';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_CHUNKS = 'chunks';
const STORE_META = 'meta';

interface SerializedChunk {
  id: string;
  filePath: string;
  chunkIndex: number;
  startLine: number;
  endLine: number;
  content: string;
  contentHash: string;
  embeddingBuffer?: ArrayBuffer;
  embeddingModel?: CodeChunk['embeddingModel'];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }

  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'filePath' });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunkStore = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
        chunkStore.createIndex('by_file', 'filePath', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function serializeChunk(chunk: CodeChunk): SerializedChunk {
  let embeddingBuffer: ArrayBuffer | undefined;
  if (chunk.embedding) {
    const copy = new Float32Array(chunk.embedding.length);
    copy.set(chunk.embedding);
    embeddingBuffer = copy.buffer;
  }

  return {
    id: chunk.id,
    filePath: chunk.filePath,
    chunkIndex: chunk.chunkIndex,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    content: chunk.content,
    contentHash: chunk.contentHash,
    embeddingBuffer,
    embeddingModel: chunk.embeddingModel,
  };
}

function deserializeChunk(raw: SerializedChunk): CodeChunk {
  return {
    id: raw.id,
    filePath: raw.filePath,
    chunkIndex: raw.chunkIndex,
    startLine: raw.startLine,
    endLine: raw.endLine,
    content: raw.content,
    contentHash: raw.contentHash,
    embedding: raw.embeddingBuffer ? new Float32Array(raw.embeddingBuffer) : undefined,
    embeddingModel: raw.embeddingModel,
  };
}

function runTransaction<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | void
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue: T;

        tx.oncomplete = () => resolve(resultValue);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));

        Promise.resolve(executor(tx))
          .then((val) => {
            if (val !== undefined) {
              resultValue = val;
            }
          })
          .catch((err) => {
            try {
              tx.abort();
            } catch {
              // Ignore abort errors
            }
            reject(err);
          });
      })
  );
}

function promisifyRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function getMetaFlag(key: string): Promise<boolean> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_META, 'readonly');
    const record = await promisifyRequest<{ key: string; value: boolean } | undefined>(
      tx.objectStore(STORE_META).get(key)
    );
    return Boolean(record?.value);
  } catch {
    return false;
  }
}

export async function setMetaFlag(key: string, value: boolean): Promise<void> {
  try {
    await runTransaction([STORE_META], 'readwrite', (tx) => {
      tx.objectStore(STORE_META).put({ key, value });
    });
  } catch {
    // Graceful degradation if storage is blocked
  }
}

export async function getAllStoredFiles(): Promise<StoredFile[]> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const files = await promisifyRequest<StoredFile[]>(tx.objectStore(STORE_FILES).getAll());
    return files.sort((a, b) => a.filePath.localeCompare(b.filePath));
  } catch {
    return [];
  }
}

export async function getAllCodeChunks(): Promise<CodeChunk[]> {
  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_CHUNKS, 'readonly');
    const rawChunks = await promisifyRequest<SerializedChunk[]>(
      tx.objectStore(STORE_CHUNKS).getAll()
    );
    return rawChunks
      .map(deserializeChunk)
      .sort((a, b) =>
        a.filePath === b.filePath ? a.chunkIndex - b.chunkIndex : a.filePath.localeCompare(b.filePath)
      );
  } catch {
    return [];
  }
}

/**
 * Upserts uploaded files into IndexedDB and smartly chunks only new or modified files.
 * Preserves existing embeddings for unchanged files so unchanged files skip re-embedding.
 */
export async function upsertWorkspaceFiles(
  inputs: Array<{ filePath: string; content: string }>
): Promise<{
  files: StoredFile[];
  chunks: CodeChunk[];
  addedCount: number;
  skippedUnchangedCount: number;
}> {
  const existingFiles = await getAllStoredFiles();
  const existingMap = new Map(existingFiles.map((f) => [f.filePath, f]));

  const filesToWrite: StoredFile[] = [];
  const filePathsToRechunk: string[] = [];
  const newChunksToWrite: CodeChunk[] = [];
  let addedCount = 0;
  let skippedUnchangedCount = 0;

  for (const input of inputs) {
    const built = buildStoredFile(input.filePath, input.content);
    const prev = existingMap.get(built.filePath);

    if (prev && prev.contentHash === built.contentHash) {
      skippedUnchangedCount++;
      continue;
    }

    addedCount++;
    filesToWrite.push(built);
    filePathsToRechunk.push(built.filePath);
    newChunksToWrite.push(...chunkCodeFile(built.filePath, built.content));
  }

  if (filesToWrite.length > 0) {
    try {
      const existingChunks = await getAllCodeChunks();
      const rechunkSet = new Set(filePathsToRechunk);
      const staleChunkIds = existingChunks
        .filter((c) => rechunkSet.has(c.filePath))
        .map((c) => c.id);

      await runTransaction([STORE_FILES, STORE_CHUNKS, STORE_META], 'readwrite', (tx) => {
        const fileStore = tx.objectStore(STORE_FILES);
        const chunkStore = tx.objectStore(STORE_CHUNKS);
        const metaStore = tx.objectStore(STORE_META);

        for (const f of filesToWrite) {
          fileStore.put(f);
        }
        for (const id of staleChunkIds) {
          chunkStore.delete(id);
        }
        for (const chunk of newChunksToWrite) {
          chunkStore.put(serializeChunk(chunk));
        }
        metaStore.put({ key: 'workspaceInitialized', value: true });
      });
    } catch {
      // Fallback gracefully if IndexedDB quota or private browsing blocks persistence
      const mergedFileMap = new Map(existingFiles.map((f) => [f.filePath, f]));
      for (const f of filesToWrite) mergedFileMap.set(f.filePath, f);
      const allFiles = Array.from(mergedFileMap.values()).sort((a, b) =>
        a.filePath.localeCompare(b.filePath)
      );
      const allChunks = allFiles.flatMap((f) => chunkCodeFile(f.filePath, f.content));
      return { files: allFiles, chunks: allChunks, addedCount, skippedUnchangedCount };
    }
  }

  const [files, chunks] = await Promise.all([getAllStoredFiles(), getAllCodeChunks()]);
  return { files, chunks, addedCount, skippedUnchangedCount };
}

/**
 * Persists computed Float32Array embeddings onto their chunks in IndexedDB.
 */
export async function saveChunkEmbeddings(chunks: CodeChunk[]): Promise<void> {
  if (chunks.length === 0) return;
  try {
    await runTransaction([STORE_CHUNKS], 'readwrite', (tx) => {
      const store = tx.objectStore(STORE_CHUNKS);
      for (const chunk of chunks) {
        store.put(serializeChunk(chunk));
      }
    });
  } catch {
    // Graceful degradation
  }
}

/**
 * Clears all stored files and chunks from IndexedDB and records that workspace was intentionally cleared.
 */
export async function clearWorkspaceStorage(): Promise<void> {
  try {
    await runTransaction([STORE_FILES, STORE_CHUNKS, STORE_META], 'readwrite', (tx) => {
      tx.objectStore(STORE_FILES).clear();
      tx.objectStore(STORE_CHUNKS).clear();
      tx.objectStore(STORE_META).put({ key: 'workspaceInitialized', value: true });
    });
  } catch {
    // Graceful degradation
  }
}

/**
 * Calculates exact persisted payload bytes (files + chunks + Float32Array vectors) and browser storage quota.
 */
export async function getWorkspaceStorageStats(
  files: StoredFile[],
  chunks: CodeChunk[]
): Promise<StorageStats> {
  const fileBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
  const chunkBytes = chunks.reduce((acc, c) => {
    const textBytes = c.content.length;
    const vectorBytes = c.embedding ? c.embedding.byteLength : 0;
    return acc + textBytes + vectorBytes;
  }, 0);

  let quotaBytes = 50 * 1024 * 1024; // 50 MB sensible default display quota
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      if (estimate.quota && estimate.quota > 0) {
        quotaBytes = Math.min(estimate.quota, 512 * 1024 * 1024);
      }
    } catch {
      // Ignore estimate errors
    }
  }

  return {
    usedBytes: fileBytes + chunkBytes,
    quotaBytes,
    fileCount: files.length,
    chunkCount: chunks.length,
    embeddedChunkCount: chunks.filter((c) => Boolean(c.embedding)).length,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
