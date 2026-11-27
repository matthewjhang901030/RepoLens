import { useCallback, useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import {
  Check,
  Code,
  Copy,
  Download,
  GitBranch,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CodeChunk, StoredFile } from '../types/repolens';
import { buildArchitectureMap, sanitizeMermaidCode } from '../rag/mermaidBuilder';

interface ArchitectureMapProps {
  files: StoredFile[];
  chunks: CodeChunk[];
  theme: 'dark' | 'light';
}

function getMermaidThemeConfig(activeTheme: 'dark' | 'light') {
  if (activeTheme === 'dark') {
    return {
      theme: 'base' as const,
      themeVariables: {
        darkMode: true,
        background: '#090C12',
        primaryColor: '#161D2C',
        primaryTextColor: '#E6EDF3',
        primaryBorderColor: '#6366F1',
        lineColor: '#64748B',
        secondaryColor: '#111622',
        tertiaryColor: '#0E121A',
        edgeLabelBackground: '#111622',
        fontFamily: '"Plus Jakarta Sans", sans-serif',
        fontSize: '13px',
      },
    };
  }
  return {
    theme: 'base' as const,
    themeVariables: {
      darkMode: false,
      background: '#F8FAFC',
      primaryColor: '#FFFFFF',
      primaryTextColor: '#0F172A',
      primaryBorderColor: '#6366F1',
      lineColor: '#64748B',
      secondaryColor: '#F1F5F9',
      tertiaryColor: '#E2E8F0',
      edgeLabelBackground: '#FFFFFF',
      fontFamily: '"Plus Jakarta Sans", sans-serif',
      fontSize: '13px',
    },
  };
}

export function ArchitectureMap({ files, chunks, theme }: ArchitectureMapProps) {
  const [mermaidCode, setMermaidCode] = useState<string>('');
  const [svgMarkup, setSvgMarkup] = useState<string>('');
  const [nodeCount, setNodeCount] = useState<number>(0);
  const [edgeCount, setEdgeCount] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const [renderNotice, setRenderNotice] = useState<string | null>(null);

  // Interactive zoom & pan viewport state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef({ x: 0, y: 0 });

  const renderMermaidSvg = useCallback(
    async (rawCode: string, activeTheme: 'dark' | 'light') => {
      const sanitized = sanitizeMermaidCode(rawCode);
      setMermaidCode(sanitized);
      setRenderNotice(null);

      try {
        const themeCfg = getMermaidThemeConfig(activeTheme);
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: themeCfg.theme,
          themeVariables: themeCfg.themeVariables,
          flowchart: {
            curve: 'basis',
            padding: 18,
            nodeSpacing: 45,
            rankSpacing: 55,
            useMaxWidth: false,
            htmlLabels: false,
          },
        });

        const uniqueId = `repolens_arch_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const { svg } = await mermaid.render(uniqueId, sanitized);
        setSvgMarkup(svg);
      } catch {
        // Auto-repair fallback: strip optional styling lines and retry minimal safe graph
        try {
          const minimal = sanitized
            .split('\n')
            .filter((line) => !line.trim().startsWith('classDef ') && !line.trim().startsWith('class '))
            .join('\n');
          const retryId = `repolens_retry_${Date.now()}`;
          const { svg } = await mermaid.render(retryId, minimal);
          setSvgMarkup(svg);
          setMermaidCode(minimal);
          setRenderNotice('Auto-repaired Mermaid syntax for clean rendering.');
        } catch {
          setRenderNotice('Unable to render SVG diagram in this viewport; Mermaid source is available below.');
          setSvgMarkup('');
          setShowSource(true);
        }
      }
    },
    []
  );

  const handleGenerate = useCallback(async () => {
    setIsGenerating(true);
    try {
      const analysis = buildArchitectureMap(files, chunks);
      setNodeCount(analysis.nodes.length);
      setEdgeCount(analysis.edges.length);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      await renderMermaidSvg(analysis.mermaidCode, theme);
    } finally {
      setIsGenerating(false);
    }
  }, [files, chunks, theme, renderMermaidSvg]);

  // Re-theme rendered diagram when theme toggles if a diagram already exists
  useEffect(() => {
    if (mermaidCode && files.length > 0) {
      void renderMermaidSvg(mermaidCode, theme);
    }
  }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clear rendered diagram if workspace is emptied
  useEffect(() => {
    if (files.length === 0) {
      setMermaidCode('');
      setSvgMarkup('');
      setNodeCount(0);
      setEdgeCount(0);
    }
  }, [files.length]);

  const handleCopyMermaid = async () => {
    if (!mermaidCode) return;
    try {
      await navigator.clipboard.writeText(mermaidCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleExportSvg = () => {
    if (!svgMarkup) return;
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'repolens-architecture.svg';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!svgMarkup) return;
    setIsPanning(true);
    panOriginRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setPan({
      x: e.clientX - panOriginRef.current.x,
      y: e.clientY - panOriginRef.current.y,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-white dark:bg-[#0B0E14]">
      {/* Toolbar */}
      <div className="shrink-0 px-3.5 py-2.5 border-b border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#0E121A] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={files.length === 0 || isGenerating}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isGenerating ? 'Analyzing...' : svgMarkup ? 'Regenerate' : 'Generate Diagram'}</span>
          </button>

          {svgMarkup && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {nodeCount} modules · {edgeCount} edges
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {mermaidCode && (
            <>
              <button
                type="button"
                onClick={() => setShowSource((prev) => !prev)}
                aria-pressed={showSource}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                  showSource
                    ? 'border-indigo-500/60 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26]'
                }`}
              >
                <Code className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Source</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyMermaid()}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] transition-colors whitespace-nowrap cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{copied ? 'Copied' : 'Copy Mermaid Code'}</span>
              </button>

              <button
                type="button"
                disabled={!svgMarkup}
                onClick={handleExportSvg}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export SVG</span>
              </button>
            </>
          )}
        </div>
      </div>

      {renderNotice && (
        <div className="px-3.5 py-1.5 text-xs bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200">
          {renderNotice}
        </div>
      )}

      {/* Interactive Mermaid Canvas */}
      <div className="flex-1 relative overflow-hidden flex flex-col">
        {!svgMarkup && !mermaidCode ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <GitBranch className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-3" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Auto Architecture Map
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 max-w-xs leading-relaxed">
              Analyze uploaded files, imports, exports, and chunk boundaries to generate an interactive Mermaid.js dependency flowchart.
            </p>
            <button
              type="button"
              disabled={files.length === 0 || isGenerating}
              onClick={() => void handleGenerate()}
              className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Generate Diagram</span>
            </button>
          </div>
        ) : (
          <div
            data-testid="mermaid-viewport"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`flex-1 relative overflow-hidden bg-slate-50/40 dark:bg-[#090C12] ${
              isPanning ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            {/* Pan/Zoom Transformed SVG */}
            <div
              data-testid="mermaid-svg-canvas"
              className="w-full h-full flex items-center justify-center p-6 select-none [&_svg]:max-w-full [&_svg]:h-auto"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
                transition: isPanning ? 'none' : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
              // Mermaid renders sanitized SVG using securityLevel: 'strict'
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />

            {/* Zoom & Reset Controls */}
            <div className="absolute bottom-3 right-3 flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-[#263042] bg-white/95 dark:bg-[#111622]/95 shadow-sm">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
                aria-label="Zoom out diagram"
                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2130] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                aria-label="Zoom in diagram"
                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2130] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                aria-label="Reset zoom and pan"
                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2130] cursor-pointer"
                title="Reset view"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Sanitized Mermaid Syntax Drawer */}
        {showSource && mermaidCode && (
          <div className="h-44 shrink-0 border-t border-slate-200 dark:border-[#212836] bg-slate-50 dark:bg-[#0D111A] overflow-auto p-3">
            <pre className="text-[11.5px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {mermaidCode}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
