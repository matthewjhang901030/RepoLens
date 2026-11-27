import type { CodeChunk, ModelDownloadState, SearchResult } from '../types/repolens';
import {
  computeLocalLexicalVector,
  normalizeVector,
  rankChunksByVector,
} from './similarity';

export const EMBEDDER_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDER_SIZE_LABEL = '~23 MB';

type FeatureExtractionPipeline = (
  inputs: string | string[],
  options?: { pooling?: 'mean' | 'cls' | 'none'; normalize?: boolean }
) => Promise<{ data: Float32Array; dims: number[] }>;

interface EmbedderState {
  pipeline: FeatureExtractionPipeline | null;
  device: 'webgpu' | 'wasm' | null;
  loadingPromise: Promise<'minilm-webgpu' | 'minilm-wasm'> | null;
}

const state: EmbedderState = {
  pipeline: null,
  device: null,
  loadingPromise: null,
};

/**
 * Detects whether WebGPU adapter is genuinely available in the current browser.
 */
export async function detectWebGpuSupport(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<unknown | null> };
  };
  if (!nav.gpu?.requestAdapter) return false;
  try {
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

export function getLoadedEmbedderMode(): 'minilm-webgpu' | 'minilm-wasm' | null {
  if (!state.pipeline || !state.device) return null;
  return state.device === 'webgpu' ? 'minilm-webgpu' : 'minilm-wasm';
}

/**
 * Loads Xenova/all-MiniLM-L6-v2 with WebGPU acceleration and automatic WASM fallback.
 * Never throws uncaught errors to the console; surfaces clean failure reasons for graceful fallback.
 */
export async function loadMiniLmEmbedder(
  onProgress?: (progress: ModelDownloadState) => void
): Promise<{ ok: true; mode: 'minilm-webgpu' | 'minilm-wasm' } | { ok: false; reason: string }> {
  if (state.pipeline && state.device) {
    return { ok: true, mode: state.device === 'webgpu' ? 'minilm-webgpu' : 'minilm-wasm' };
  }

  if (state.loadingPromise) {
    try {
      const mode = await state.loadingPromise;
      return { ok: true, mode };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : 'Model load unavailable',
      };
    }
  }

  const preferWebGpu = await detectWebGpuSupport();

  const loadWithDevice = async (
    targetDevice: 'webgpu' | 'wasm'
  ): Promise<FeatureExtractionPipeline> => {
    const transformers = await import('@huggingface/transformers');
    if (transformers.env) {
      transformers.env.allowLocalModels = false;
      transformers.env.useBrowserCache = true;
    }

    const extractor = await transformers.pipeline('feature-extraction', EMBEDDER_MODEL_ID, {
      device: targetDevice,
      dtype: targetDevice === 'webgpu' ? 'fp32' : 'q8',
      progress_callback: (info: {
        status?: string;
        file?: string;
        progress?: number;
        loaded?: number;
        total?: number;
      }) => {
        if (!onProgress) return;
        const pct =
          typeof info.progress === 'number'
            ? Math.min(100, Math.max(0, Math.round(info.progress)))
            : info.status === 'ready'
              ? 100
              : 15;
        onProgress({
          active: info.status !== 'ready',
          modelName: 'all-MiniLM-L6-v2',
          file: info.file,
          progress: pct,
          statusText:
            info.status === 'done' || info.status === 'ready'
              ? `Ready (${targetDevice.toUpperCase()})`
              : `Downloading ${info.file || 'weights'} (${pct}%)`,
        });
      },
    });

    return extractor as unknown as FeatureExtractionPipeline;
  };

  state.loadingPromise = (async () => {
    if (preferWebGpu) {
      try {
        const pipe = await loadWithDevice('webgpu');
        state.pipeline = pipe;
        state.device = 'webgpu';
        return 'minilm-webgpu';
      } catch {
        // Automatic fallback to WASM without emitting console errors
      }
    }

    const wasmPipe = await loadWithDevice('wasm');
    state.pipeline = wasmPipe;
    state.device = 'wasm';
    return 'minilm-wasm';
  })();

  try {
    const mode = await state.loadingPromise;
    return { ok: true, mode };
  } catch (err) {
    state.loadingPromise = null;
    state.pipeline = null;
    state.device = null;
    return {
      ok: false,
      reason:
        err instanceof Error
          ? err.message
          : 'Unable to load MiniLM-L6-v2 from CDN; falling back to local vector search.',
    };
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Generates normalized embeddings for chunks in small batches so the UI never freezes.
 * Skips chunks that already have embeddings computed with the active target model.
 */
export async function embedCodeChunks(
  chunks: CodeChunk[],
  useNeuralModel: boolean,
  onBatchProgress?: (completed: number, total: number) => void
): Promise<{
  chunks: CodeChunk[];
  mode: 'minilm-webgpu' | 'minilm-wasm' | 'local-lexical';
  newlyEmbedded: number;
}> {
  const activeMode: 'minilm-webgpu' | 'minilm-wasm' | 'local-lexical' =
    useNeuralModel && state.pipeline && state.device
      ? state.device === 'webgpu'
        ? 'minilm-webgpu'
        : 'minilm-wasm'
      : 'local-lexical';

  const result: CodeChunk[] = [...chunks];
  const pendingIndices: number[] = [];

  for (let i = 0; i < result.length; i++) {
    const c = result[i];
    if (!c.embedding || c.embeddingModel !== activeMode) {
      pendingIndices.push(i);
    }
  }

  const total = pendingIndices.length;
  if (total === 0) {
    onBatchProgress?.(result.length, result.length);
    return { chunks: result, mode: activeMode, newlyEmbedded: 0 };
  }

  const batchSize = activeMode === 'local-lexical' ? 16 : 4;
  let completed = 0;

  for (let offset = 0; offset < pendingIndices.length; offset += batchSize) {
    const batchIndices = pendingIndices.slice(offset, offset + batchSize);

    if (activeMode !== 'local-lexical' && state.pipeline) {
      try {
        const inputs = batchIndices.map((idx) => {
          const c = result[idx];
          return `File: ${c.filePath} (lines ${c.startLine}-${c.endLine})\n${c.content}`;
        });
        const output = await state.pipeline(inputs, { pooling: 'mean', normalize: true });
        const dim = output.dims[output.dims.length - 1] || 384;

        batchIndices.forEach((chunkIdx, batchPos) => {
          const slice = output.data.slice(batchPos * dim, (batchPos + 1) * dim);
          result[chunkIdx] = {
            ...result[chunkIdx],
            embedding: normalizeVector(new Float32Array(slice)),
            embeddingModel: activeMode,
          };
        });
      } catch {
        // Fallback batch to local vectors gracefully
        for (const chunkIdx of batchIndices) {
          const c = result[chunkIdx];
          result[chunkIdx] = {
            ...c,
            embedding: computeLocalLexicalVector(`${c.filePath}\n${c.content}`),
            embeddingModel: 'local-lexical',
          };
        }
      }
    } else {
      for (const chunkIdx of batchIndices) {
        const c = result[chunkIdx];
        result[chunkIdx] = {
          ...c,
          embedding: computeLocalLexicalVector(`${c.filePath}\n${c.content}`),
          embeddingModel: 'local-lexical',
        };
      }
    }

    completed += batchIndices.length;
    onBatchProgress?.(completed, total);
    await yieldToMainThread();
  }

  return { chunks: result, mode: activeMode, newlyEmbedded: total };
}

/**
 * Performs client-side semantic vector search over indexed code chunks using Cosine Similarity,
 * returning exact retrieval latency measured via performance.now().
 */
export async function searchCodebase(
  chunks: CodeChunk[],
  query: string,
  topK = 5
): Promise<{
  results: SearchResult[];
  latencyMs: number;
  mode: 'minilm-webgpu' | 'minilm-wasm' | 'local-lexical';
}> {
  const start = performance.now();

  if (chunks.length === 0 || !query.trim()) {
    return {
      results: [],
      latencyMs: Number((performance.now() - start).toFixed(2)),
      mode: getLoadedEmbedderMode() ?? 'local-lexical',
    };
  }

  let queryVector: Float32Array;
  let mode: 'minilm-webgpu' | 'minilm-wasm' | 'local-lexical' = 'local-lexical';

  const hasMiniLmEmbeddings = chunks.some(
    (c) => c.embedding && (c.embeddingModel === 'minilm-webgpu' || c.embeddingModel === 'minilm-wasm')
  );

  if (state.pipeline && state.device && hasMiniLmEmbeddings) {
    try {
      const output = await state.pipeline(query, { pooling: 'mean', normalize: true });
      queryVector = normalizeVector(new Float32Array(output.data));
      mode = state.device === 'webgpu' ? 'minilm-webgpu' : 'minilm-wasm';
    } catch {
      queryVector = computeLocalLexicalVector(query);
      mode = 'local-lexical';
    }
  } else {
    queryVector = computeLocalLexicalVector(query);
    mode = 'local-lexical';
  }

  const results = rankChunksByVector(chunks, queryVector, query, topK);
  const latencyMs = Number(Math.max(0.1, performance.now() - start).toFixed(1));

  return { results, latencyMs, mode };
}
