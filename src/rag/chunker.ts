import type { CodeChunk, StoredFile, SupportedLanguage } from '../types/repolens';

export const DEFAULT_CHUNK_LINES = 40;
export const DEFAULT_OVERLAP_LINES = 8;

const SUPPORTED_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.py',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.json',
  '.md',
  '.markdown',
]);

const IGNORED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  '.DS_Store',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svg',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.mp3',
  '.mp4',
  '.wav',
  '.mov',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.lock',
]);

/**
 * Normalizes uploaded paths (strips leading slashes, collapses backslashes, drops root folder wrapper if needed).
 */
export function normalizeFilePath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/')
    .trim();
}

/**
 * Determines whether a file path should be skipped (node_modules, .git, binary files, unsupported extensions).
 */
export function shouldIgnoreFile(filePath: string, sampleText?: string): boolean {
  const normalized = normalizeFilePath(filePath);
  if (!normalized) return true;

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (IGNORED_SEGMENTS.has(segment)) {
      return true;
    }
  }

  const lower = normalized.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (BINARY_EXTENSIONS.has(ext)) {
    return true;
  }

  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    return true;
  }

  if (sampleText !== undefined && isLikelyBinaryContent(sampleText)) {
    return true;
  }

  return false;
}

/**
 * Quick binary check: rejects text containing null bytes or excessive control characters.
 */
export function isLikelyBinaryContent(text: string): boolean {
  const checkLen = Math.min(text.length, 4096);
  let nonPrintable = 0;
  for (let i = 0; i < checkLen; i++) {
    const code = text.charCodeAt(i);
    if (code === 0) return true;
    if (code < 9 || (code > 13 && code < 32)) {
      nonPrintable++;
    }
  }
  return checkLen > 0 && nonPrintable / checkLen > 0.1;
}

/**
 * Maps a file path extension to a SupportedLanguage for syntax highlighting.
 */
export function detectLanguage(filePath: string): SupportedLanguage {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'javascript';
  }
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  return 'text';
}

/**
 * Fast, deterministic FNV-1a 32-bit hash encoded as hex for change detection.
 */
export function computeContentHash(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Creates a StoredFile record from a path and text content.
 */
export function buildStoredFile(filePath: string, content: string): StoredFile {
  const normalized = normalizeFilePath(filePath);
  const normalizedContent = content.replace(/\r\n/g, '\n');
  const lines = normalizedContent.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  const encoder = new TextEncoder();

  return {
    filePath: normalized,
    content: normalizedContent,
    language: detectLanguage(normalized),
    lineCount: lines.length,
    sizeBytes: encoder.encode(normalizedContent).byteLength,
    contentHash: computeContentHash(normalizedContent),
    updatedAt: Date.now(),
  };
}

/**
 * Splits a code file into logical overlapping chunks (~40 lines per chunk with 8-line overlap),
 * attempting to break cleanly near blank lines or block boundaries when close to the target window.
 */
export function chunkCodeFile(
  filePath: string,
  content: string,
  chunkSize = DEFAULT_CHUNK_LINES,
  overlap = DEFAULT_OVERLAP_LINES
): CodeChunk[] {
  const normalizedPath = normalizeFilePath(filePath);
  const normalizedContent = content.replace(/\r\n/g, '\n');
  const lines = normalizedContent.split('\n');

  // Remove trailing empty line created by final newline if file has more than 1 line
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length === 0) {
    return [];
  }

  const safeChunkSize = Math.max(8, chunkSize);
  const safeOverlap = Math.min(Math.max(0, overlap), Math.floor(safeChunkSize / 2));

  const chunks: CodeChunk[] = [];
  let startIdx = 0;
  let chunkIndex = 0;

  while (startIdx < lines.length) {
    let endIdx = Math.min(startIdx + safeChunkSize, lines.length);

    // If not at the end of file, look up to 5 lines back for a clean logical break (blank line or closing brace)
    if (endIdx < lines.length) {
      const searchFloor = Math.max(startIdx + Math.floor(safeChunkSize * 0.75), startIdx + 1);
      for (let probe = endIdx; probe >= searchFloor; probe--) {
        const line = lines[probe - 1]?.trim() ?? '';
        if (line === '' || line === '}' || line === '};' || line === '},' || line.startsWith('export ')) {
          endIdx = line.startsWith('export ') && probe - 1 > searchFloor ? probe - 1 : probe;
          break;
        }
      }
    }

    const slice = lines.slice(startIdx, endIdx).join('\n');
    const startLine = startIdx + 1;
    const endLine = endIdx;

    chunks.push({
      id: `${normalizedPath}::${chunkIndex}::${startLine}-${endLine}`,
      filePath: normalizedPath,
      chunkIndex,
      startLine,
      endLine,
      content: slice,
      contentHash: computeContentHash(`${normalizedPath}:${startLine}:${endLine}:${slice}`),
    });

    if (endIdx >= lines.length) {
      break;
    }

    const nextStart = Math.max(startIdx + 1, endIdx - safeOverlap);
    startIdx = nextStart;
    chunkIndex++;
  }

  return chunks;
}
