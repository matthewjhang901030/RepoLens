import type { ModelDownloadState, SearchResult } from '../types/repolens';
import { detectWebGpuSupport } from './embedder';
import { tokenizeCodeText } from './similarity';

export const QWEN_MODEL_ID = 'Qwen/Qwen2.5-0.5B-Instruct';
export const QWEN_SIZE_LABEL = '~350 MB';

export type LlmTier = 'chrome-ai' | 'qwen-webgpu' | 'qwen-wasm' | 'offline-synthesis';

interface ChromeLanguageModelSession {
  promptStreaming: (prompt: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelApi {
  availability?: () => Promise<string>;
  capabilities?: () => Promise<{ available?: string }>;
  create: (options?: { systemPrompt?: string; signal?: AbortSignal }) => Promise<ChromeLanguageModelSession>;
}

type TextGenPipeline = (
  messages: Array<{ role: string; content: string }>,
  options: Record<string, unknown>
) => Promise<unknown>;

interface GeneratorState {
  qwenPipeline: TextGenPipeline | null;
  qwenDevice: 'webgpu' | 'wasm' | null;
  qwenLoading: Promise<'qwen-webgpu' | 'qwen-wasm'> | null;
}

const genState: GeneratorState = {
  qwenPipeline: null,
  qwenDevice: null,
  qwenLoading: null,
};

function getChromeLanguageModelApi(): ChromeLanguageModelApi | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    LanguageModel?: ChromeLanguageModelApi;
    ai?: { languageModel?: ChromeLanguageModelApi };
  };
  return win.LanguageModel ?? win.ai?.languageModel ?? null;
}

/**
 * Tier 1 detection: checks Chrome's built-in LanguageModel API (Gemini Nano).
 */
export async function detectChromeBuiltInAi(): Promise<boolean> {
  const api = getChromeLanguageModelApi();
  if (!api) return false;
  try {
    if (typeof api.availability === 'function') {
      const status = await api.availability();
      return status === 'available' || status === 'readily';
    }
    if (typeof api.capabilities === 'function') {
      const caps = await api.capabilities();
      return caps?.available === 'readily';
    }
    return false;
  } catch {
    return false;
  }
}

export function getLoadedQwenTier(): 'qwen-webgpu' | 'qwen-wasm' | null {
  if (!genState.qwenPipeline || !genState.qwenDevice) return null;
  return genState.qwenDevice === 'webgpu' ? 'qwen-webgpu' : 'qwen-wasm';
}

/**
 * Tier 2 loader: downloads Qwen/Qwen2.5-0.5B-Instruct via @huggingface/transformers after user consent.
 */
export async function loadQwenLocalModel(
  onProgress?: (progress: ModelDownloadState) => void
): Promise<{ ok: true; tier: 'qwen-webgpu' | 'qwen-wasm' } | { ok: false; reason: string }> {
  if (genState.qwenPipeline && genState.qwenDevice) {
    return {
      ok: true,
      tier: genState.qwenDevice === 'webgpu' ? 'qwen-webgpu' : 'qwen-wasm',
    };
  }

  if (genState.qwenLoading) {
    try {
      const tier = await genState.qwenLoading;
      return { ok: true, tier };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'Load failed' };
    }
  }

  const preferWebGpu = await detectWebGpuSupport();

  const tryLoad = async (device: 'webgpu' | 'wasm'): Promise<TextGenPipeline> => {
    const transformers = await import('@huggingface/transformers');
    if (transformers.env) {
      transformers.env.allowLocalModels = false;
      transformers.env.useBrowserCache = true;
    }

    const pipe = await transformers.pipeline('text-generation', QWEN_MODEL_ID, {
      device,
      dtype: device === 'webgpu' ? 'q4f16' : 'q4',
      progress_callback: (info: { status?: string; file?: string; progress?: number }) => {
        if (!onProgress) return;
        const pct =
          typeof info.progress === 'number'
            ? Math.min(100, Math.max(0, Math.round(info.progress)))
            : info.status === 'ready'
              ? 100
              : 10;
        onProgress({
          active: info.status !== 'ready',
          modelName: 'Qwen2.5-0.5B-Instruct',
          file: info.file,
          progress: pct,
          statusText:
            info.status === 'ready' || info.status === 'done'
              ? `Ready (${device.toUpperCase()})`
              : `Downloading ${info.file || 'model'} (${pct}%)`,
        });
      },
    });
    return pipe as unknown as TextGenPipeline;
  };

  genState.qwenLoading = (async () => {
    if (preferWebGpu) {
      try {
        const pipe = await tryLoad('webgpu');
        genState.qwenPipeline = pipe;
        genState.qwenDevice = 'webgpu';
        return 'qwen-webgpu';
      } catch {
        // Silent fallback to WASM
      }
    }
    const pipe = await tryLoad('wasm');
    genState.qwenPipeline = pipe;
    genState.qwenDevice = 'wasm';
    return 'qwen-wasm';
  })();

  try {
    const tier = await genState.qwenLoading;
    return { ok: true, tier };
  } catch (err) {
    genState.qwenLoading = null;
    genState.qwenPipeline = null;
    genState.qwenDevice = null;
    return {
      ok: false,
      reason:
        err instanceof Error
          ? err.message
          : 'Unable to load Qwen2.5-0.5B-Instruct; using Smart Offline Synthesis.',
    };
  }
}

/**
 * Formats the Top 5 retrieved code chunks as a strictly grounded CONTEXT block.
 */
export function buildGroundedContextBlock(results: SearchResult[]): string {
  return results
    .map((item, idx) => {
      const { chunk, score } = item;
      return [
        `### Source ${idx + 1}: [${chunk.filePath}:${chunk.startLine}-${chunk.endLine}] (relevance ${(score * 100).toFixed(0)}%)`,
        '```',
        chunk.content,
        '```',
      ].join('\n');
    })
    .join('\n\n');
}

export const STRICT_GROUNDING_SYSTEM_PROMPT =
  'You are RepoLens, a precise local codebase assistant. Answer the user question STRICTLY based on the provided CONTEXT code chunks. Never invent functions, files, or behavior not shown in the context. Whenever you reference code, cite the exact source using the format [filePath:startLine-endLine]. Be concise, clear, and structured.';

function extractKeySymbolsFromChunk(content: string): string[] {
  const symbols: string[] = [];
  const patterns = [
    /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(([^)]*)\)/g,
    /(?:export\s+)?class\s+([A-Za-z0-9_$]+)/g,
    /(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/g,
    /^(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/gm,
  ];

  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      const sig = match[2] !== undefined ? `${match[1]}(${match[2].trim()})` : match[1];
      if (!symbols.includes(sig)) symbols.push(sig);
    }
  }

  // JSON top-level or nested configuration sections
  const jsonSectionRegex = /^\s*"([a-zA-Z0-9_-]+)"\s*:\s*\{/gm;
  let jMatch: RegExpExecArray | null;
  while ((jMatch = jsonSectionRegex.exec(content)) !== null) {
    const key = `"${jMatch[1]}" config block`;
    if (!symbols.includes(key)) symbols.push(key);
  }

  return symbols.slice(0, 5);
}

function findRelevantLines(content: string, startLine: number, queryTokens: string[]): string[] {
  const lines = content.split('\n');
  const scored: Array<{ lineNum: number; text: string; hits: number }> = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed === '{' || trimmed === '}' || trimmed === '});' || trimmed.startsWith('*')) {
      return;
    }
    const lower = trimmed.toLowerCase();
    let hits = 0;
    for (const qt of queryTokens) {
      if (lower.includes(qt)) hits += 2;
    }
    if (/(export |throw new |return |if \(|path ===|windowMs|tokenAlgorithm|maxRequests|requireRole|verifyAccessToken|checkRateLimit)/.test(trimmed)) {
      hits += 1;
    }
    if (hits > 0) {
      scored.push({ lineNum: startLine + idx, text: trimmed, hits });
    }
  });

  scored.sort((a, b) => b.hits - a.hits || a.lineNum - b.lineNum);
  return scored.slice(0, 3).map((s) => `L${s.lineNum}: \`${s.text.slice(0, 96)}\``);
}

/**
 * Tier 3: Smart Offline Synthesis fallback that produces a deeply grounded,
 * structured technical answer with exact [filePath:startLine-endLine] citations.
 */
export function buildOfflineSynthesisResponse(query: string, results: SearchResult[]): string {
  if (results.length === 0) {
    return 'No matching code chunks were found in the current workspace. Upload source files or click **Index Codebase** to populate the local vector index.';
  }

  const queryTokens = Array.from(new Set(tokenizeCodeText(query)));
  const topChunks = results.slice(0, Math.min(4, results.length));

  const lines: string[] = [];
  const primary = topChunks[0].chunk;
  const primarySymbols = extractKeySymbolsFromChunk(primary.content);

  lines.push(
    `Based on the retrieved local code chunks, the most relevant logic lives in [${primary.filePath}:${primary.startLine}-${primary.endLine}]${
      primarySymbols.length > 0 ? ` (defining ${primarySymbols.map((s) => `\`${s}\``).join(', ')})` : ''
    }.`
  );
  lines.push('');

  for (const item of topChunks) {
    const { chunk, score } = item;
    const tag = `[${chunk.filePath}:${chunk.startLine}-${chunk.endLine}]`;
    const symbols = extractKeySymbolsFromChunk(chunk.content);
    const highlights = findRelevantLines(chunk.content, chunk.startLine, queryTokens);

    lines.push(`**${chunk.filePath}** ${tag} — match ${(score * 100).toFixed(0)}%`);
    if (symbols.length > 0) {
      lines.push(`- Symbols: ${symbols.map((s) => `\`${s}\``).join(', ')}`);
    }
    if (highlights.length > 0) {
      for (const h of highlights) {
        lines.push(`- ${h}`);
      }
    } else {
      const firstMeaningful = chunk.content
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      if (firstMeaningful) {
        lines.push(`- Starts with \`${firstMeaningful.slice(0, 90)}\``);
      }
    }
    lines.push('');
  }

  lines.push(
    `Click any inline citation above to jump straight to those lines in the Code Viewer.`
  );

  return lines.join('\n').trim();
}

export interface StreamGenerationParams {
  query: string;
  results: SearchResult[];
  signal: AbortSignal;
  onToken: (accumulatedText: string, tokensPerSec: number) => void;
}

export interface StreamGenerationResult {
  text: string;
  tier: LlmTier;
  tokensPerSec: number;
  aborted: boolean;
}

/**
 * Runs tiered browser-side generation with real-time token streaming and AbortController support.
 */
export async function generateGroundedAnswer({
  query,
  results,
  signal,
  onToken,
}: StreamGenerationParams): Promise<StreamGenerationResult> {
  const contextBlock = buildGroundedContextBlock(results);
  const fullPrompt = `CONTEXT:\n${contextBlock}\n\nUSER QUESTION:\n${query}\n\nRespond concisely and cite every code claim using [filePath:startLine-endLine].`;

  // Tier 1: Chrome built-in LanguageModel API (Gemini Nano)
  const chromeAvailable = await detectChromeBuiltInAi();
  if (chromeAvailable) {
    const api = getChromeLanguageModelApi();
    if (api) {
      let session: ChromeLanguageModelSession | null = null;
      try {
        session = await api.create({
          systemPrompt: STRICT_GROUNDING_SYSTEM_PROMPT,
          signal,
        });
        const stream = session.promptStreaming(fullPrompt, { signal });
        const startTime = performance.now();
        let accumulated = '';
        let tokenCount = 0;

        for await (const chunk of stream) {
          if (signal.aborted) {
            return {
              text: accumulated,
              tier: 'chrome-ai',
              tokensPerSec: calcSpeed(tokenCount, startTime),
              aborted: true,
            };
          }
          // Chrome LanguageModel streams either cumulative or delta strings depending on version
          if (chunk.startsWith(accumulated) && accumulated.length > 0) {
            const delta = chunk.slice(accumulated.length);
            accumulated = chunk;
            tokenCount += Math.max(1, delta.split(/\s+/).filter(Boolean).length);
          } else {
            accumulated += chunk;
            tokenCount += Math.max(1, chunk.split(/\s+/).filter(Boolean).length);
          }
          onToken(accumulated, calcSpeed(tokenCount, startTime));
        }

        const speed = calcSpeed(tokenCount, startTime);
        return { text: accumulated, tier: 'chrome-ai', tokensPerSec: speed, aborted: false };
      } catch {
        if (signal.aborted) {
          return { text: '', tier: 'chrome-ai', tokensPerSec: 0, aborted: true };
        }
        // Gracefully fall through to Tier 2 or Tier 3
      } finally {
        try {
          session?.destroy?.();
        } catch {
          // Ignore destroy errors
        }
      }
    }
  }

  // Tier 2: Qwen2.5-0.5B-Instruct via @huggingface/transformers (if user opted in and loaded)
  if (genState.qwenPipeline && genState.qwenDevice) {
    const tier: LlmTier = genState.qwenDevice === 'webgpu' ? 'qwen-webgpu' : 'qwen-wasm';
    try {
      const transformers = await import('@huggingface/transformers');
      const startTime = performance.now();
      let accumulated = '';
      let tokenCount = 0;

      const streamer =
        transformers.TextStreamer && (genState.qwenPipeline as unknown as { tokenizer?: unknown }).tokenizer
          ? new transformers.TextStreamer(
              (genState.qwenPipeline as unknown as { tokenizer: never }).tokenizer,
              {
                skip_prompt: true,
                skip_special_tokens: true,
                callback_function: (textDelta: string) => {
                  if (signal.aborted) return;
                  accumulated += textDelta;
                  tokenCount += 1;
                  onToken(accumulated, calcSpeed(tokenCount, startTime));
                },
              }
            )
          : undefined;

      const output = await genState.qwenPipeline(
        [
          { role: 'system', content: STRICT_GROUNDING_SYSTEM_PROMPT },
          { role: 'user', content: fullPrompt },
        ],
        {
          max_new_tokens: 280,
          temperature: 0.2,
          do_sample: false,
          ...(streamer ? { streamer } : {}),
        }
      );

      if (!accumulated && Array.isArray(output) && output[0]?.generated_text) {
        const gen = output[0].generated_text;
        accumulated =
          Array.isArray(gen) ? String(gen[gen.length - 1]?.content ?? '') : String(gen);
        tokenCount = Math.max(1, accumulated.split(/\s+/).length);
        onToken(accumulated, calcSpeed(tokenCount, startTime));
      }

      return {
        text: accumulated || buildOfflineSynthesisResponse(query, results),
        tier,
        tokensPerSec: calcSpeed(Math.max(1, tokenCount), startTime),
        aborted: signal.aborted,
      };
    } catch {
      if (signal.aborted) {
        return { text: '', tier, tokensPerSec: 0, aborted: true };
      }
      // Fall through cleanly to Tier 3 Offline Synthesis
    }
  }

  // Tier 3: Smart Offline Synthesis (streams smoothly with AbortController support)
  const synthesized = buildOfflineSynthesisResponse(query, results);
  const parts = synthesized.match(/\S+\s*|\n+/g) ?? [synthesized];
  const startTime = performance.now();
  let accumulated = '';
  let emitted = 0;

  for (const part of parts) {
    if (signal.aborted) {
      return {
        text: accumulated,
        tier: 'offline-synthesis',
        tokensPerSec: calcSpeed(emitted, startTime),
        aborted: true,
      };
    }

    accumulated += part;
    emitted += 1;
    onToken(accumulated, calcSpeed(emitted, startTime));

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 14);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  return {
    text: accumulated,
    tier: 'offline-synthesis',
    tokensPerSec: calcSpeed(emitted, startTime),
    aborted: false,
  };
}

function calcSpeed(tokens: number, startTimeMs: number): number {
  const elapsedSec = Math.max(0.05, (performance.now() - startTimeMs) / 1000);
  return Number((tokens / elapsedSec).toFixed(1));
}
