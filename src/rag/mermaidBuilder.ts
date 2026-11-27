import type { CodeChunk, StoredFile } from '../types/repolens';

export interface DependencyEdge {
  from: string;
  to: string;
  label: string;
}

export interface ModuleNodeSummary {
  filePath: string;
  nodeId: string;
  exports: string[];
  chunkCount: number;
  category: 'config' | 'entry' | 'module' | 'style' | 'doc';
}

export interface ArchitectureAnalysis {
  nodes: ModuleNodeSummary[];
  edges: DependencyEdge[];
  mermaidCode: string;
}

/**
 * Resolves a relative import specifier (e.g. `./auth.js`, `../config/service.json`)
 * against the importing file's path and the set of known workspace files.
 */
export function resolveRelativeImport(
  fromFilePath: string,
  specifier: string,
  knownFiles: Set<string>
): string | null {
  if (!specifier.startsWith('.')) {
    // Check if an exact workspace filename matches (e.g. Python `import auth`)
    for (const candidate of knownFiles) {
      const base = candidate.replace(/\.[^.]+$/, '');
      if (base === specifier || base.endsWith(`/${specifier}`)) {
        return candidate;
      }
    }
    return null;
  }

  const fromParts = fromFilePath.split('/');
  fromParts.pop(); // remove filename
  const specParts = specifier.split('/');

  for (const part of specParts) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      fromParts.pop();
    } else {
      fromParts.push(part);
    }
  }

  const joined = fromParts.join('/');
  if (knownFiles.has(joined)) return joined;

  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '.py', '.css'];
  for (const ext of extensions) {
    if (knownFiles.has(joined + ext)) return joined + ext;
    if (knownFiles.has(`${joined}/index${ext}`)) return `${joined}/index${ext}`;
  }

  return null;
}

/**
 * Extracts JS/TS/Python/HTML/CSS imports and exported symbol names from a file.
 */
export function extractFileSymbolsAndImports(file: StoredFile): {
  imports: Array<{ specifier: string; symbols: string[] }>;
  exports: string[];
} {
  const imports: Array<{ specifier: string; symbols: string[] }> = [];
  const exports: string[] = [];
  const content = file.content;

  // ES module imports: import { a, b } from './x' or import foo from './x'
  const esImportRegex =
    /import\s+(?:type\s+)?(?:(\*\s+as\s+\w+)|\{([^}]+)\}|([A-Za-z0-9_$]+))(?:\s*,\s*\{([^}]+)\})?\s+from\s+['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = esImportRegex.exec(content)) !== null) {
    const named1 = match[2] || '';
    const defaultName = match[3] || '';
    const named2 = match[4] || '';
    const specifier = match[5];
    const symbols = [defaultName, ...named1.split(','), ...named2.split(',')]
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    imports.push({ specifier, symbols });
  }

  // CommonJS require(...)
  const requireRegex = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = requireRegex.exec(content)) !== null) {
    imports.push({ specifier: match[1], symbols: [] });
  }

  // Python imports: from foo.bar import baz
  const pyFromRegex = /from\s+([a-zA-Z0-9_.]+)\s+import\s+([a-zA-Z0-9_,\s]+)/g;
  while ((match = pyFromRegex.exec(content)) !== null) {
    const specifier = match[1].replace(/\./g, '/');
    const symbols = match[2]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    imports.push({ specifier, symbols });
  }

  // HTML script/link src/href
  if (file.language === 'html') {
    const htmlRefRegex = /(?:src|href)=['"]([^'"]+)['"]/g;
    while ((match = htmlRefRegex.exec(content)) !== null) {
      imports.push({ specifier: match[1], symbols: [] });
    }
  }

  // Exported functions, classes, consts
  const exportRegex =
    /export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface)\s+([A-Za-z0-9_$]+)/g;
  while ((match = exportRegex.exec(content)) !== null) {
    if (!exports.includes(match[1])) {
      exports.push(match[1]);
    }
  }

  // Python defs/classes
  if (file.language === 'python') {
    const pyDefRegex = /^(?:async\s+)?(?:def|class)\s+([A-Za-z0-9_]+)/gm;
    while ((match = pyDefRegex.exec(content)) !== null) {
      if (!exports.includes(match[1])) {
        exports.push(match[1]);
      }
    }
  }

  // JSON top-level keys
  if (file.language === 'json') {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed).slice(0, 4)) {
          exports.push(key);
        }
      }
    } catch {
      // Ignore malformed JSON gracefully
    }
  }

  return { imports, exports: exports.slice(0, 4) };
}

/**
 * Generates a Mermaid-safe alphanumeric node ID from a file path.
 */
export function makeSafeNodeId(filePath: string, index: number): string {
  const cleaned = filePath.replace(/[^a-zA-Z0-9]/g, '_').replace(/^_+/, '');
  return `N${index}_${cleaned.slice(0, 28) || 'file'}`;
}

/**
 * Sanitizes text for inclusion inside Mermaid quoted node or edge labels,
 * stripping characters that frequently break Mermaid parsers.
 */
export function sanitizeMermaidLabel(raw: string): string {
  return raw
    .replace(/["`]/g, "'")
    .replace(/[<>]/g, '')
    .replace(/[{}[\]()]/g, ' ')
    .replace(/\|/g, '/')
    .replace(/-->|==>|-.->/g, ' to ')
    .replace(/;/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Sanitizes and auto-repairs raw Mermaid flowchart code so Mermaid.js never crashes on special characters.
 */
export function sanitizeMermaidCode(rawCode: string): string {
  const cleaned = rawCode
    .replace(/```mermaid/gi, '')
    .replace(/```/g, '')
    .trim();

  const lines = cleaned.split('\n').map((l) => l.trimEnd());
  const output: string[] = [];

  let hasHeader = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/^(graph|flowchart)\s+(TD|TB|LR|RL|BT)\b/i.test(trimmed)) {
      if (!hasHeader) {
        output.push(trimmed.replace(/^flowchart/i, 'graph'));
        hasHeader = true;
      }
      continue;
    }

    if (!hasHeader) {
      output.push('graph TD');
      hasHeader = true;
    }

    // Preserve Mermaid styling and subgraph directives
    if (
      trimmed.startsWith('classDef ') ||
      trimmed.startsWith('class ') ||
      trimmed.startsWith('subgraph ') ||
      trimmed === 'end' ||
      trimmed.startsWith('style ') ||
      trimmed.startsWith('%%')
    ) {
      output.push(line);
      continue;
    }

    // Auto-repair edge labels containing unescaped brackets/quotes: A -->|raw| B
    const edgeMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*(-->|-.->|==>)\s*\|([^|]+)\|\s*([A-Za-z0-9_]+)$/);
    if (edgeMatch) {
      const [, from, arrow, rawLabel, to] = edgeMatch;
      const unwrapped = rawLabel.trim().replace(/^["']+|["']+$/g, '');
      output.push(`  ${from} ${arrow}|${sanitizeMermaidLabel(unwrapped)}| ${to}`);
      continue;
    }

    // Auto-repair simple unlabelled edge: A --> B
    const simpleEdgeMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*(-->|-.->|==>)\s*([A-Za-z0-9_]+)$/);
    if (simpleEdgeMatch) {
      const [, from, arrow, to] = simpleEdgeMatch;
      output.push(`  ${from} ${arrow} ${to}`);
      continue;
    }

    // Auto-repair node definitions: ID["Label"] or ID[Label]
    const nodeMatch = trimmed.match(/^([A-Za-z0-9_]+)\s*\[\s*"?([\s\S]+?)"?\s*\]$/);
    if (nodeMatch) {
      const [, id, label] = nodeMatch;
      const safeLabel = label
        .split('<br/>')
        .map((part) => sanitizeMermaidLabel(part))
        .filter(Boolean)
        .join('<br/>');
      output.push(`  ${id}["${safeLabel}"]`);
      continue;
    }

    // Pass through already-safe lines without risky characters
    output.push(line);
  }

  if (!hasHeader) {
    return 'graph TD\n  Empty["No files loaded in workspace"]';
  }

  return output.join('\n');
}

function classifyCategory(file: StoredFile): ModuleNodeSummary['category'] {
  if (file.language === 'json' || file.filePath.includes('config')) return 'config';
  if (file.language === 'css') return 'style';
  if (file.language === 'markdown') return 'doc';
  if (/(router|index|main|app|server)\./i.test(file.filePath)) return 'entry';
  return 'module';
}

/**
 * Analyzes uploaded files, imports, exports, and chunk summaries to produce a valid
 * Mermaid.js `graph TD` diagram showing module dependencies and data flow.
 */
export function buildArchitectureMap(
  files: StoredFile[],
  chunks: CodeChunk[]
): ArchitectureAnalysis {
  if (files.length === 0) {
    return {
      nodes: [],
      edges: [],
      mermaidCode: 'graph TD\n  Empty["Upload files to map codebase architecture"]',
    };
  }

  const knownFiles = new Set(files.map((f) => f.filePath));
  const chunkCountByFile = new Map<string, number>();
  for (const chunk of chunks) {
    chunkCountByFile.set(chunk.filePath, (chunkCountByFile.get(chunk.filePath) ?? 0) + 1);
  }

  const nodeMap = new Map<string, ModuleNodeSummary>();
  const edges: DependencyEdge[] = [];
  const edgeKeys = new Set<string>();

  files.forEach((file, idx) => {
    const { exports } = extractFileSymbolsAndImports(file);
    nodeMap.set(file.filePath, {
      filePath: file.filePath,
      nodeId: makeSafeNodeId(file.filePath, idx + 1),
      exports,
      chunkCount: chunkCountByFile.get(file.filePath) ?? 1,
      category: classifyCategory(file),
    });
  });

  for (const file of files) {
    const { imports } = extractFileSymbolsAndImports(file);
    for (const imp of imports) {
      const target = resolveRelativeImport(file.filePath, imp.specifier, knownFiles);
      if (target && target !== file.filePath) {
        const key = `${file.filePath}->${target}`;
        if (!edgeKeys.has(key)) {
          edgeKeys.add(key);
          const label =
            imp.symbols.length > 0
              ? imp.symbols.slice(0, 2).join(', ')
              : target.endsWith('.json')
                ? 'reads config'
                : 'imports';
          edges.push({ from: file.filePath, to: target, label });
        }
      }
    }
  }

  const lines: string[] = ['graph TD'];
  const nodes = Array.from(nodeMap.values());

  // Add a virtual HTTP Client entrypoint if a router/api handler exists
  const entryNode = nodes.find((n) => n.category === 'entry');
  if (entryNode) {
    lines.push('  Client["HTTP Client / Caller"]');
  }

  for (const node of nodes) {
    const symbolHint =
      node.exports.length > 0 ? node.exports.slice(0, 3).join(', ') : `${node.chunkCount} chunks`;
    const safeTitle = sanitizeMermaidLabel(node.filePath);
    const safeSub = sanitizeMermaidLabel(symbolHint);
    lines.push(`  ${node.nodeId}["${safeTitle}\\n${safeSub}"]`);
  }

  if (entryNode) {
    lines.push(`  Client -->|"request"| ${entryNode.nodeId}`);
  }

  for (const edge of edges) {
    const fromNode = nodeMap.get(edge.from);
    const toNode = nodeMap.get(edge.to);
    if (fromNode && toNode) {
      lines.push(`  ${fromNode.nodeId} -->|"${sanitizeMermaidLabel(edge.label)}"| ${toNode.nodeId}`);
    }
  }

  // If no explicit imports were found between multiple files, link them under a Workspace root
  if (edges.length === 0 && nodes.length > 1) {
    lines.push('  Workspace["Workspace Root"]');
    for (const node of nodes) {
      lines.push(`  Workspace --> ${node.nodeId}`);
    }
  }

  return {
    nodes,
    edges,
    mermaidCode: sanitizeMermaidCode(lines.join('\n')),
  };
}
