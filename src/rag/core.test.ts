import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStoredFile,
  chunkCodeFile,
  computeContentHash,
  shouldIgnoreFile,
} from './chunker';
import {
  computeLocalLexicalVector,
  cosineSimilarity,
  normalizeVector,
  rankChunksByVector,
} from './similarity';
import { extractUniqueCitations, parseInlineCitations } from './citations';
import { buildArchitectureMap, sanitizeMermaidCode } from './mermaidBuilder';
import { buildOfflineSynthesisResponse } from './generator';
import { DEMO_PROJECT_FILES } from '../data/demoProject';
import { tokenizeLine } from '../utils/syntaxHighlight';

test('chunker filters node_modules, .git, and binary files', () => {
  assert.equal(shouldIgnoreFile('node_modules/lodash/index.js'), true);
  assert.equal(shouldIgnoreFile('.git/config'), true);
  assert.equal(shouldIgnoreFile('assets/logo.png'), true);
  assert.equal(shouldIgnoreFile('src/auth.js', 'const ok = true;\0binary'), true);
  assert.equal(shouldIgnoreFile('src/auth.js', 'export const ok = true;'), false);
  assert.equal(shouldIgnoreFile('config/service.json', '{"ok": true}'), false);
});

test('chunker splits files into ~40-line overlapping chunks with preserved line ranges', () => {
  const lines = Array.from({ length: 95 }, (_, idx) => `const value_${idx + 1} = ${idx + 1};`);
  const chunks = chunkCodeFile('src/sample.js', lines.join('\n'), 40, 8);

  assert.ok(chunks.length >= 3, `Expected at least 3 chunks, got ${chunks.length}`);
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[0].endLine, 40);
  // Second chunk must overlap first chunk by 8 lines (starts at line 33)
  assert.equal(chunks[1].startLine, 33);
  assert.equal(chunks[chunks.length - 1].endLine, 95);
  assert.equal(computeContentHash('abc'), computeContentHash('abc'));
  assert.notEqual(computeContentHash('abc'), computeContentHash('abd'));
});

test('similarity ranks auth and rate-limit chunks accurately via cosine similarity', () => {
  const v1 = normalizeVector(new Float32Array([3, 4]));
  assert.ok(Math.abs(cosineSimilarity(v1, v1) - 1) < 1e-5);

  const chunks = DEMO_PROJECT_FILES.flatMap((f) => chunkCodeFile(f.filePath, f.content)).map((c) => ({
    ...c,
    embedding: computeLocalLexicalVector(`${c.filePath}\n${c.content}`),
    embeddingModel: 'local-lexical' as const,
  }));

  const jwtQuery = 'How does verifyAccessToken validate JWT signatures and expiration?';
  const jwtResults = rankChunksByVector(chunks, computeLocalLexicalVector(jwtQuery), jwtQuery, 5);
  assert.equal(jwtResults[0].chunk.filePath, 'src/auth.js');

  const rateQuery = 'sliding window checkRateLimit maxRequestsPerWindow';
  const rateResults = rankChunksByVector(chunks, computeLocalLexicalVector(rateQuery), rateQuery, 5);
  assert.ok(
    rateResults[0].chunk.filePath === 'src/router.js' ||
      rateResults[0].chunk.filePath === 'config/service.json'
  );
});

test('citation parser converts inline [filePath:start-end] tags into structured segments', () => {
  const text =
    'JWT verification runs in [src/auth.js:42-88] and routes call it in [src/router.js:58-92], repeating [src/auth.js:42-88].';
  const segments = parseInlineCitations(text, ['src/auth.js', 'src/router.js']);
  const citationSegments = segments.filter((s) => s.type === 'citation');

  assert.equal(citationSegments.length, 3);
  assert.equal(citationSegments[0].type === 'citation' && citationSegments[0].citation.filePath, 'src/auth.js');
  assert.equal(citationSegments[0].type === 'citation' && citationSegments[0].citation.startLine, 42);
  assert.equal(citationSegments[0].type === 'citation' && citationSegments[0].citation.endLine, 88);

  const unique = extractUniqueCitations(text, ['src/auth.js', 'src/router.js']);
  assert.equal(unique.length, 2);
});

test('mermaidBuilder detects demo project dependencies and sanitizes risky characters', () => {
  const files = DEMO_PROJECT_FILES.map((f) => buildStoredFile(f.filePath, f.content));
  const chunks = files.flatMap((f) => chunkCodeFile(f.filePath, f.content));
  const arch = buildArchitectureMap(files, chunks);

  assert.equal(arch.nodes.length, 3);
  assert.ok(arch.edges.some((e) => e.from === 'src/router.js' && e.to === 'src/auth.js'));
  assert.ok(arch.edges.some((e) => e.from === 'src/auth.js' && e.to === 'config/service.json'));
  assert.ok(arch.mermaidCode.startsWith('graph TD'));

  const dirty = '```mermaid\nflowchart TD\n  A[foo("bar") --> {baz}]\n  A -->|call(x; y)| B\n```';
  const sanitized = sanitizeMermaidCode(dirty);
  assert.ok(sanitized.startsWith('graph TD'));
  assert.ok(!sanitized.includes('```'));
  assert.ok(!sanitized.includes('{baz}'));
  assert.equal(sanitizeMermaidCode(sanitized), sanitized);
  assert.equal(sanitizeMermaidCode(arch.mermaidCode), arch.mermaidCode);
});

test('offline synthesis cites retrieved chunks accurately and syntax highlighter tokenizes JS/JSON', () => {
  const chunks = DEMO_PROJECT_FILES.flatMap((f) => chunkCodeFile(f.filePath, f.content)).map((c) => ({
    ...c,
    embedding: computeLocalLexicalVector(`${c.filePath}\n${c.content}`),
    embeddingModel: 'local-lexical' as const,
  }));
  const query = 'Where is requireRole enforced?';
  const results = rankChunksByVector(chunks, computeLocalLexicalVector(query), query, 3);
  const answer = buildOfflineSynthesisResponse(query, results);

  const citations = extractUniqueCitations(answer, DEMO_PROJECT_FILES.map((f) => f.filePath));
  assert.ok(citations.length >= 1);

  const jsTokens = tokenizeLine('export async function verifyAccessToken(token) {', 'javascript');
  assert.ok(jsTokens.some((t) => t.kind === 'keyword' && t.value === 'export'));
  assert.ok(jsTokens.some((t) => t.kind === 'function' && t.value === 'verifyAccessToken'));

  const jsonTokens = tokenizeLine('  "port": 8080,', 'json');
  assert.ok(jsonTokens.some((t) => t.kind === 'property' && t.value === '"port"'));
  assert.ok(jsonTokens.some((t) => t.kind === 'number' && t.value === '8080'));
});
