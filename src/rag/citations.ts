import type { Citation } from '../types/repolens';

export type InlineSegment =
  | { type: 'text'; text: string }
  | { type: 'citation'; citation: Citation };

// Matches [src/auth.js:12-45] or [config/service.json:L1-L32]
const CITATION_REGEX = /\[([a-zA-Z0-9_.\-/]+):L?(\d+)(?:-L?(\d+))?\]/g;

/**
 * Formats a compact display label like `auth.js:L10-L45` or full relative path if ambiguous.
 */
export function formatCitationLabel(filePath: string, startLine: number, endLine: number): string {
  const fileName = filePath.split('/').pop() || filePath;
  if (startLine === endLine) {
    return `${fileName}:L${startLine}`;
  }
  return `${fileName}:L${startLine}-L${endLine}`;
}

/**
 * Splits a markdown/prose response containing `[filePath:startLine-endLine]` tags
 * into structured inline text and interactive citation segments.
 */
export function parseInlineCitations(
  text: string,
  knownFilePaths?: string[]
): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let lastIndex = 0;

  CITATION_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CITATION_REGEX.exec(text)) !== null) {
    const matchStart = match.index;
    if (matchStart > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, matchStart) });
    }

    const rawPath = match[1];
    const startLine = Math.max(1, parseInt(match[2], 10));
    const endLine = Math.max(startLine, parseInt(match[3] || match[2], 10));

    // Resolve shorthand filenames (e.g. `auth.js`) to full workspace filePath if available
    let resolvedPath = rawPath;
    if (knownFilePaths && !knownFilePaths.includes(rawPath)) {
      const suffixMatch = knownFilePaths.find(
        (fp) => fp === rawPath || fp.endsWith(`/${rawPath}`)
      );
      if (suffixMatch) {
        resolvedPath = suffixMatch;
      }
    }

    segments.push({
      type: 'citation',
      citation: {
        filePath: resolvedPath,
        startLine,
        endLine,
        label: formatCitationLabel(resolvedPath, startLine, endLine),
      },
    });

    lastIndex = CITATION_REGEX.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) });
  }

  return segments;
}

/**
 * Extracts unique citations from text in order of appearance.
 */
export function extractUniqueCitations(text: string, knownFilePaths?: string[]): Citation[] {
  const segments = parseInlineCitations(text, knownFilePaths);
  const seen = new Set<string>();
  const citations: Citation[] = [];

  for (const seg of segments) {
    if (seg.type !== 'citation') continue;
    const key = `${seg.citation.filePath}:${seg.citation.startLine}-${seg.citation.endLine}`;
    if (!seen.has(key)) {
      seen.add(key);
      citations.push(seg.citation);
    }
  }

  return citations;
}
