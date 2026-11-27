import type { CodeChunk, SearchResult } from '../types/repolens';

export const EMBEDDING_DIM = 384;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was',
  'were', 'what', 'how', 'does', 'when', 'where', 'which', 'who', 'why',
  'can', 'could', 'would', 'should', 'have', 'has', 'had', 'not', 'but',
  'all', 'any', 'our', 'your', 'its', 'use', 'using', 'used', 'file', 'code',
]);

/**
 * L2-normalizes a Float32Array vector in place (or returns a normalized copy).
 */
export function normalizeVector(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  const out = new Float32Array(vec.length);
  if (norm === 0) return out;
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

/**
 * Computes Cosine Similarity between two Float32Array vectors.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < len; i++) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

/**
 * Splits camelCase, snake_case, and path tokens into normalized searchable terms.
 */
export function tokenizeCodeText(text: string): string[] {
  const splitCamel = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9_]+/g, ' ')
    .replace(/_/g, ' ')
    .toLowerCase();

  return splitCamel
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

function hashToken(token: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Deterministic 384-d signed feature-hashing vector (unigram + character trigram + bigram)
 * used as an instant zero-download local vector representation before or if MiniLM-L6-v2 is declined.
 */
export function computeLocalLexicalVector(text: string, dim = EMBEDDING_DIM): Float32Array {
  const vec = new Float32Array(dim);
  const tokens = tokenizeCodeText(text);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // Unigram projection (two independent hashes for low collision)
    const idx1 = hashToken(token, 17) % dim;
    const sign1 = (hashToken(token, 31) & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * 2.0;

    const idx2 = hashToken(token, 73) % dim;
    const sign2 = (hashToken(token, 97) & 1) === 0 ? 1 : -1;
    vec[idx2] += sign2 * 1.25;

    // Character 3-grams for partial matches (e.g., "auth" <-> "authentication")
    if (token.length >= 4) {
      for (let g = 0; g <= token.length - 3; g++) {
        const gram = token.slice(g, g + 3);
        const gIdx = hashToken(gram, 131) % dim;
        const gSign = (hashToken(gram, 193) & 1) === 0 ? 1 : -1;
        vec[gIdx] += gSign * 0.45;
      }
    }

    // Token bigrams for phrase fidelity (e.g., "rate limit", "verify token")
    if (i + 1 < tokens.length) {
      const bigram = `${token}_${tokens[i + 1]}`;
      const bIdx = hashToken(bigram, 257) % dim;
      const bSign = (hashToken(bigram, 311) & 1) === 0 ? 1 : -1;
      vec[bIdx] += bSign * 1.5;
    }
  }

  return normalizeVector(vec);
}

/**
 * Computes an exact keyword overlap boost for code identifiers & filenames.
 */
export function computeKeywordOverlapBoost(query: string, chunk: CodeChunk): number {
  const qTokens = Array.from(new Set(tokenizeCodeText(query)));
  if (qTokens.length === 0) return 0;

  const target = `${chunk.filePath} ${chunk.content}`.toLowerCase();
  const targetTokens = new Set(tokenizeCodeText(target));

  let matched = 0;
  for (const qt of qTokens) {
    if (targetTokens.has(qt)) {
      matched += 1;
    } else if (target.includes(qt)) {
      matched += 0.6;
    }
  }

  return (matched / qTokens.length) * 0.25;
}

/**
 * Pure top-K ranking over embedded chunks using Cosine Similarity + subtle exact-identifier boost.
 */
export function rankChunksByVector(
  chunks: CodeChunk[],
  queryVector: Float32Array,
  queryText: string,
  topK = 5
): SearchResult[] {
  const scored: SearchResult[] = [];

  for (const chunk of chunks) {
    const vec = chunk.embedding ?? computeLocalLexicalVector(`${chunk.filePath}\n${chunk.content}`);
    const baseCosine = cosineSimilarity(queryVector, vec);
    const lexicalBoost = computeKeywordOverlapBoost(queryText, chunk);
    const combined = Math.min(0.999, Math.max(0, baseCosine + lexicalBoost));
    scored.push({ chunk, score: combined });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
