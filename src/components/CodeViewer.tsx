import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Copy, Layers, FileCode2 } from 'lucide-react';
import type { CodeChunk, HighlightRange, StoredFile } from '../types/repolens';
import { tokenizeLine, type TokenKind } from '../utils/syntaxHighlight';

interface CodeViewerProps {
  file: StoredFile | null;
  fileChunks: CodeChunk[];
  highlightRange: HighlightRange | null;
  showChunkOverlay: boolean;
  onToggleChunkOverlay: () => void;
}

const TOKEN_CLASSES: Record<TokenKind, string> = {
  keyword: 'text-indigo-600 dark:text-indigo-400 font-medium',
  string: 'text-emerald-700 dark:text-emerald-400',
  comment: 'text-slate-400 dark:text-slate-500 italic',
  number: 'text-amber-600 dark:text-amber-300',
  function: 'text-sky-700 dark:text-sky-300',
  type: 'text-teal-700 dark:text-teal-300',
  property: 'text-blue-700 dark:text-blue-300',
  operator: 'text-slate-600 dark:text-slate-400',
  punctuation: 'text-slate-500 dark:text-slate-400',
  plain: 'text-slate-800 dark:text-[#E6EDF3]',
};

export function CodeViewer({
  file,
  fileChunks,
  highlightRange,
  showChunkOverlay,
  onToggleChunkOverlay,
}: CodeViewerProps) {
  const [copied, setCopied] = useState(false);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const lines = useMemo(() => {
    if (!file) return [];
    const raw = file.content.split('\n');
    if (raw.length > 1 && raw[raw.length - 1] === '') {
      raw.pop();
    }
    return raw;
  }, [file]);

  const tokenizedLines = useMemo(() => {
    if (!file) return [];
    return lines.map((line) => tokenizeLine(line, file.language));
  }, [file, lines]);

  // Map starting lines to chunks for the Chunk Boundary Overlay inspector
  const chunkStartsByLine = useMemo(() => {
    const map = new Map<number, CodeChunk[]>();
    for (const chunk of fileChunks) {
      const existing = map.get(chunk.startLine) ?? [];
      existing.push(chunk);
      map.set(chunk.startLine, existing);
    }
    return map;
  }, [fileChunks]);

  // Determine which lines belong to overlapping chunk windows
  const overlapLineSet = useMemo(() => {
    const counts = new Map<number, number>();
    for (const chunk of fileChunks) {
      for (let ln = chunk.startLine; ln <= chunk.endLine; ln++) {
        counts.set(ln, (counts.get(ln) ?? 0) + 1);
      }
    }
    const overlap = new Set<number>();
    counts.forEach((count, ln) => {
      if (count > 1) overlap.add(ln);
    });
    return overlap;
  }, [fileChunks]);

  const activeHighlight =
    file && highlightRange && highlightRange.filePath === file.filePath ? highlightRange : null;

  // Smooth scroll-to-and-highlight line range when highlightLines() is invoked
  useEffect(() => {
    if (!activeHighlight) return;
    const targetEl = lineRefs.current.get(activeHighlight.startLine);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeHighlight]);

  const handleCopy = async () => {
    if (!file) return;
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Graceful fallback
    }
  };

  if (!file) {
    return (
      <section
        aria-label="Code viewer"
        className="h-full flex flex-col items-center justify-center p-8 text-center bg-white dark:bg-[#0B0E14]"
      >
        <FileCode2 className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-3" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
          No file selected
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
          Select a source file from the Explorer or drop a repository folder to inspect syntax-highlighted code and chunk boundaries.
        </p>
      </section>
    );
  }

  const breadcrumbs = file.filePath.split('/');

  return (
    <section
      aria-label={`Code viewer for ${file.filePath}`}
      className="h-full flex flex-col bg-white dark:bg-[#0B0E14] overflow-hidden"
    >
      {/* File Breadcrumb & Inspector Header */}
      <div className="h-10 shrink-0 px-3.5 border-b border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#0E121A] flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 min-w-0 text-xs font-mono">
          {breadcrumbs.map((segment, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <span key={`${segment}-${idx}`} className="flex items-center gap-1 min-w-0">
                {idx > 0 && (
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                )}
                <span
                  className={
                    isLast
                      ? 'text-slate-900 dark:text-slate-100 font-medium truncate'
                      : 'text-slate-500 dark:text-slate-400 truncate'
                  }
                >
                  {segment}
                </span>
              </span>
            );
          })}
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700 mx-1.5" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {lines.length} lines · {fileChunks.length} {fileChunks.length === 1 ? 'chunk' : 'chunks'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleChunkOverlay}
            aria-pressed={showChunkOverlay}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              showChunkOverlay
                ? 'border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                : 'border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chunk Overlay</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy file contents"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden md:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Active Highlight Banner */}
      {activeHighlight && (
        <div
          className="px-3.5 py-1.5 text-xs font-mono bg-indigo-50 dark:bg-indigo-500/10 border-b border-indigo-200 dark:border-indigo-500/25 text-indigo-700 dark:text-indigo-300 flex items-center justify-between"
          data-testid="active-highlight-banner"
        >
          <span>
            Highlighted citation range: L{activeHighlight.startLine}–L{activeHighlight.endLine}
          </span>
          <span className="text-[11px] opacity-80">{file.filePath}</span>
        </div>
      )}

      {/* Code Lines Viewport */}
      <div className="flex-1 overflow-auto font-mono text-[13px] leading-6 py-2" data-testid="code-lines">
        <div className="min-w-max">
          {tokenizedLines.map((tokens, idx) => {
            const lineNum = idx + 1;
            const isHighlighted =
              activeHighlight !== null &&
              lineNum >= activeHighlight.startLine &&
              lineNum <= activeHighlight.endLine;
            const startingChunks = showChunkOverlay ? chunkStartsByLine.get(lineNum) : undefined;
            const isOverlapLine = showChunkOverlay && overlapLineSet.has(lineNum);

            return (
              <div key={lineNum}>
                {/* Chunk Boundary Overlay Header */}
                {startingChunks &&
                  startingChunks.map((chunk) => (
                    <div
                      key={chunk.id}
                      data-testid={`chunk-boundary-${chunk.chunkIndex}`}
                      className="flex items-center gap-2.5 px-3 py-1 my-1 border-y border-dashed border-indigo-300 dark:border-indigo-500/40 bg-indigo-50/70 dark:bg-indigo-500/10 text-[11px] font-mono text-indigo-700 dark:text-indigo-300 select-none"
                    >
                      <span className="font-medium">
                        Chunk #{chunk.chunkIndex + 1} · L{chunk.startLine}–L{chunk.endLine}
                      </span>
                      <span className="opacity-40" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-indigo-600/80 dark:text-indigo-300/80">
                        {chunk.embedding
                          ? `Vector ready (${chunk.embedding.length}d)`
                          : 'Pending embedding'}
                      </span>
                    </div>
                  ))}

                <div
                  ref={(el) => {
                    if (el) {
                      lineRefs.current.set(lineNum, el);
                    } else {
                      lineRefs.current.delete(lineNum);
                    }
                  }}
                  data-line-number={lineNum}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  className={`flex items-stretch px-2 transition-colors ${
                    isHighlighted
                      ? 'citation-line-flash bg-indigo-500/15'
                      : isOverlapLine
                        ? 'bg-amber-500/5 dark:bg-amber-400/[0.06]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#131823]'
                  }`}
                >
                  <span
                    className={`w-11 pr-3 text-right select-none shrink-0 tabular-nums text-xs leading-6 ${
                      isHighlighted
                        ? 'text-indigo-600 dark:text-indigo-300 font-semibold'
                        : 'text-slate-400 dark:text-slate-600'
                    }`}
                  >
                    {lineNum}
                  </span>

                  <span className="whitespace-pre pr-6 flex-1">
                    {tokens.map((tok, tIdx) => (
                      <span key={tIdx} className={TOKEN_CLASSES[tok.kind]}>
                        {tok.value}
                      </span>
                    ))}
                  </span>

                  {isOverlapLine && (
                    <span
                      className="pr-2 text-[10px] text-amber-600/80 dark:text-amber-400/70 select-none self-center"
                      title="Line shared across overlapping chunk boundary"
                    >
                      overlap
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
