export type SupportedLanguage =
  | 'javascript'
  | 'typescript'
  | 'tsx'
  | 'python'
  | 'html'
  | 'css'
  | 'json'
  | 'markdown'
  | 'text';

export interface StoredFile {
  filePath: string;
  content: string;
  language: SupportedLanguage;
  lineCount: number;
  sizeBytes: number;
  contentHash: string;
  updatedAt: number;
}

export interface CodeChunk {
  id: string;
  filePath: string;
  chunkIndex: number;
  startLine: number;
  endLine: number;
  content: string;
  contentHash: string;
  embedding?: Float32Array;
  embeddingModel?: 'minilm-webgpu' | 'minilm-wasm' | 'local-lexical';
}

export interface SearchResult {
  chunk: CodeChunk;
  score: number;
}

export interface Citation {
  filePath: string;
  startLine: number;
  endLine: number;
  label: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  retrievedChunks?: SearchResult[];
  engineLabel?: string;
  latencyMs?: number;
  tokensPerSec?: number;
  isStreaming?: boolean;
  wasAborted?: boolean;
  createdAt: number;
}

export type ActiveEngineLabel = 'WebGPU' | 'WASM' | 'Chrome AI' | 'Fallback';

export interface ModelDownloadState {
  active: boolean;
  modelName: string;
  file?: string;
  progress: number; // 0 to 100
  statusText: string;
}

export interface TelemetryState {
  engine: ActiveEngineLabel;
  embedderMode: 'unindexed' | 'local-lexical' | 'minilm-webgpu' | 'minilm-wasm';
  llmTier: 'chrome-ai' | 'qwen-webgpu' | 'qwen-wasm' | 'offline-synthesis';
  searchLatencyMs: number | null;
  tokensPerSec: number | null;
  indexedChunkCount: number;
  totalChunkCount: number;
  download: ModelDownloadState | null;
}

export interface HighlightRange {
  filePath: string;
  startLine: number;
  endLine: number;
  nonce: number;
}

export interface StorageStats {
  usedBytes: number;
  quotaBytes: number;
  fileCount: number;
  chunkCount: number;
  embeddedChunkCount: number;
}

export interface ConsentRequest {
  kind: 'embedder' | 'llm';
  modelId: string;
  displayName: string;
  sizeLabel: string;
  deviceTarget: 'WebGPU' | 'WASM';
  description: string;
}
