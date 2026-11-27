import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, FolderTree, Sparkles } from 'lucide-react';
import type {
  ActiveEngineLabel,
  ChatMessage,
  Citation,
  CodeChunk,
  ConsentRequest,
  HighlightRange,
  StorageStats,
  StoredFile,
  TelemetryState,
} from './types/repolens';
import { DEMO_PROJECT_FILES } from './data/demoProject';
import { normalizeFilePath, shouldIgnoreFile } from './rag/chunker';
import {
  clearWorkspaceStorage,
  getAllCodeChunks,
  getAllStoredFiles,
  getMetaFlag,
  getWorkspaceStorageStats,
  saveChunkEmbeddings,
  upsertWorkspaceFiles,
} from './store/idb';
import {
  detectWebGpuSupport,
  embedCodeChunks,
  EMBEDDER_MODEL_ID,
  EMBEDDER_SIZE_LABEL,
  getLoadedEmbedderMode,
  loadMiniLmEmbedder,
  searchCodebase,
} from './rag/embedder';
import {
  detectChromeBuiltInAi,
  generateGroundedAnswer,
  getLoadedQwenTier,
  loadQwenLocalModel,
  QWEN_MODEL_ID,
  QWEN_SIZE_LABEL,
} from './rag/generator';
import { extractUniqueCitations, formatCitationLabel } from './rag/citations';
import { TelemetryBar } from './components/TelemetryBar';
import { Sidebar } from './components/Sidebar';
import { CodeViewer } from './components/CodeViewer';
import { AssistantPanel, type AssistantTab } from './components/AssistantPanel';
import { ModelConsentModal } from './components/ModelConsentModal';

type MobilePane = 'files' | 'code' | 'assistant';

function deriveEngineLabel(
  embedderMode: TelemetryState['embedderMode'],
  llmTier: TelemetryState['llmTier']
): ActiveEngineLabel {
  if (llmTier === 'chrome-ai') return 'Chrome AI';
  if (llmTier === 'qwen-webgpu' || embedderMode === 'minilm-webgpu') return 'WebGPU';
  if (llmTier === 'qwen-wasm' || embedderMode === 'minilm-wasm') return 'WASM';
  return 'Fallback';
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [chunks, setChunks] = useState<CodeChunk[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [highlightRange, setHighlightRange] = useState<HighlightRange | null>(null);
  const [showChunkOverlay, setShowChunkOverlay] = useState(false);

  const [assistantTab, setAssistantTab] = useState<AssistantTab>('ask');
  const [mobilePane, setMobilePane] = useState<MobilePane>('code');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isIndexing, setIsIndexing] = useState(false);
  const [indexStatusText, setIndexStatusText] = useState<string | null>(null);
  const [consentRequest, setConsentRequest] = useState<ConsentRequest | null>(null);

  // Resizable desktop 3-pane widths: left sidebar in px (260px default), center share in % of remaining (50% default)
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [centerRatio, setCenterRatio] = useState(50);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeResizeRef = useRef<'sidebar' | 'center' | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [storageStats, setStorageStats] = useState<StorageStats>({
    usedBytes: 0,
    quotaBytes: 50 * 1024 * 1024,
    fileCount: 0,
    chunkCount: 0,
    embeddedChunkCount: 0,
  });

  const [telemetry, setTelemetry] = useState<TelemetryState>({
    engine: 'Fallback',
    embedderMode: 'local-lexical',
    llmTier: 'offline-synthesis',
    searchLatencyMs: null,
    tokensPerSec: null,
    indexedChunkCount: 0,
    totalChunkCount: 0,
    download: null,
  });

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const refreshStorageStats = useCallback(async (nextFiles: StoredFile[], nextChunks: CodeChunk[]) => {
    const stats = await getWorkspaceStorageStats(nextFiles, nextChunks);
    setStorageStats(stats);
    setTelemetry((prev) => ({
      ...prev,
      indexedChunkCount: stats.embeddedChunkCount,
      totalChunkCount: stats.chunkCount,
    }));
  }, []);

  // Boot sequence: detect Chrome Built-In AI, load IndexedDB workspace, or seed realistic 3-file demo project
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      const hasChromeAi = await detectChromeBuiltInAi();
      const alreadyInitialized = await getMetaFlag('workspaceInitialized');

      let loadedFiles = await getAllStoredFiles();
      let loadedChunks = await getAllCodeChunks();

      if (!alreadyInitialized && loadedFiles.length === 0) {
        const seeded = await upsertWorkspaceFiles(DEMO_PROJECT_FILES);
        loadedFiles = seeded.files;
        loadedChunks = seeded.chunks;
      }

      // Ensure every chunk has at least an instant local vector so search works immediately on first visit
      const needsInitialVectors = loadedChunks.some((c) => !c.embedding);
      if (needsInitialVectors && loadedChunks.length > 0) {
        const embedded = await embedCodeChunks(loadedChunks, false);
        loadedChunks = embedded.chunks;
        await saveChunkEmbeddings(loadedChunks);
      }

      if (cancelled) return;

      setFiles(loadedFiles);
      setChunks(loadedChunks);
      if (loadedFiles.length > 0) {
        const defaultFile =
          loadedFiles.find((f) => f.filePath === 'src/auth.js') ?? loadedFiles[0];
        setSelectedFilePath(defaultFile.filePath);
      }

      const llmTier = hasChromeAi ? 'chrome-ai' : 'offline-synthesis';
      const hasMiniLm = loadedChunks.find(
        (c) => c.embeddingModel === 'minilm-webgpu' || c.embeddingModel === 'minilm-wasm'
      );
      const embedderMode = hasMiniLm?.embeddingModel ?? 'local-lexical';

      setTelemetry((prev) => ({
        ...prev,
        llmTier,
        embedderMode,
        engine: deriveEngineLabel(embedderMode, llmTier),
        indexedChunkCount: loadedChunks.filter((c) => Boolean(c.embedding)).length,
        totalChunkCount: loadedChunks.length,
      }));

      await refreshStorageStats(loadedFiles, loadedChunks);
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [refreshStorageStats]);

  // Smooth mouse-drag pane resizing
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!activeResizeRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();

      if (activeResizeRef.current === 'sidebar') {
        const nextWidth = Math.min(420, Math.max(210, e.clientX - rect.left));
        setSidebarWidth(nextWidth);
      } else if (activeResizeRef.current === 'center') {
        const remainingWidth = Math.max(300, rect.width - sidebarWidth);
        const offsetInMain = e.clientX - rect.left - sidebarWidth;
        const pct = Math.min(72, Math.max(28, (offsetInMain / remainingWidth) * 100));
        setCenterRatio(pct);
      }
    };

    const handleMouseUp = () => {
      activeResizeRef.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [sidebarWidth]);

  const startResize = (which: 'sidebar' | 'center') => {
    activeResizeRef.current = which;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  /**
   * Public line-highlighting action wired to every inline and top source citation pill.
   */
  const highlightLines = useCallback((filePath: string, startLine: number, endLine: number) => {
    setSelectedFilePath(filePath);
    setHighlightRange({
      filePath,
      startLine,
      endLine,
      nonce: Date.now(),
    });
    setMobilePane('code');
  }, []);

  const handleClickCitation = useCallback(
    (citation: Citation) => {
      highlightLines(citation.filePath, citation.startLine, citation.endLine);
    },
    [highlightLines]
  );

  // Upload files or folder via drag-drop or picker
  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      const validInputs: Array<{ filePath: string; content: string }> = [];

      // Strip shared single top-level directory prefix from webkitdirectory uploads for clean paths
      const rawPaths = incoming.map((f) =>
        normalizeFilePath((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name)
      );
      const firstSegments = new Set(
        rawPaths.filter((p) => p.includes('/')).map((p) => p.split('/')[0])
      );
      const stripRootPrefix = firstSegments.size === 1 && rawPaths.every((p) => p.includes('/'));

      for (let i = 0; i < incoming.length; i++) {
        const file = incoming[i];
        let relPath = rawPaths[i];
        if (stripRootPrefix) {
          relPath = relPath.slice(relPath.indexOf('/') + 1);
        }

        if (shouldIgnoreFile(relPath)) continue;
        if (file.size > 1024 * 1024) continue; // Skip >1MB minified bundles

        try {
          const text = await file.text();
          if (shouldIgnoreFile(relPath, text)) continue;
          validInputs.push({ filePath: relPath, content: text });
        } catch {
          // Skip unreadable files cleanly
        }
      }

      if (validInputs.length === 0) {
        setIndexStatusText('No supported source files found in selection.');
        setTimeout(() => setIndexStatusText(null), 3000);
        return;
      }

      const result = await upsertWorkspaceFiles(validInputs);
      const loadedMiniLm = Boolean(getLoadedEmbedderMode());
      const embedded = await embedCodeChunks(result.chunks, loadedMiniLm);
      await saveChunkEmbeddings(embedded.chunks);

      setFiles(result.files);
      setChunks(embedded.chunks);
      setSelectedFilePath((prev) => prev ?? result.files[0]?.filePath ?? null);
      await refreshStorageStats(result.files, embedded.chunks);

      const summary =
        result.skippedUnchangedCount > 0
          ? `Added ${result.addedCount} file(s), skipped ${result.skippedUnchangedCount} unchanged.`
          : `Loaded ${result.addedCount} file(s) into IndexedDB.`;
      setIndexStatusText(summary);
      setTimeout(() => setIndexStatusText(null), 3500);
    },
    [refreshStorageStats]
  );

  // Triggered when user clicks "Index Codebase"
  const runIndexing = useCallback(
    async (useNeuralModel: boolean) => {
      setIsIndexing(true);
      try {
        let neuralReady = false;
        if (useNeuralModel) {
          setTelemetry((prev) => ({
            ...prev,
            download: {
              active: true,
              modelName: 'all-MiniLM-L6-v2',
              progress: 5,
              statusText: 'Initializing runtime...',
            },
          }));

          const loaded = await loadMiniLmEmbedder((progress) => {
            setTelemetry((prev) => ({ ...prev, download: progress }));
          });

          setTelemetry((prev) => ({ ...prev, download: null }));

          if (loaded.ok) {
            neuralReady = true;
          } else {
            setIndexStatusText('Model CDN unavailable; indexed with local vectors.');
          }
        }

        const embedded = await embedCodeChunks(chunks, neuralReady, (done, total) => {
          setIndexStatusText(`Embedding chunks ${done}/${total}...`);
        });

        await saveChunkEmbeddings(embedded.chunks);
        setChunks(embedded.chunks);
        await refreshStorageStats(files, embedded.chunks);

        setTelemetry((prev) => ({
          ...prev,
          embedderMode: embedded.mode,
          engine: deriveEngineLabel(embedded.mode, prev.llmTier),
          indexedChunkCount: embedded.chunks.filter((c) => Boolean(c.embedding)).length,
          totalChunkCount: embedded.chunks.length,
        }));

        setIndexStatusText(
          embedded.newlyEmbedded === 0
            ? 'All chunks already up to date.'
            : `Indexed ${embedded.newlyEmbedded} chunks (${
                embedded.mode === 'local-lexical' ? 'Offline Vectors' : embedded.mode
              }).`
        );
        setTimeout(() => setIndexStatusText(null), 3500);
      } finally {
        setIsIndexing(false);
      }
    },
    [chunks, files, refreshStorageStats]
  );

  const handleRequestIndexCodebase = useCallback(async () => {
    if (getLoadedEmbedderMode()) {
      await runIndexing(true);
      return;
    }
    const hasWebGpu = await detectWebGpuSupport();
    setConsentRequest({
      kind: 'embedder',
      modelId: EMBEDDER_MODEL_ID,
      displayName: 'all-MiniLM-L6-v2',
      sizeLabel: EMBEDDER_SIZE_LABEL,
      deviceTarget: hasWebGpu ? 'WebGPU' : 'WASM',
      description:
        'Download the quantized all-MiniLM-L6-v2 embedding model once to run neural semantic vector search directly in your browser. You can also continue with zero-download offline vectors.',
    });
  }, [runIndexing]);

  const handleRequestLocalLlm = useCallback(async () => {
    if (getLoadedQwenTier()) return;
    const hasWebGpu = await detectWebGpuSupport();
    setConsentRequest({
      kind: 'llm',
      modelId: QWEN_MODEL_ID,
      displayName: 'Qwen2.5-0.5B-Instruct',
      sizeLabel: QWEN_SIZE_LABEL,
      deviceTarget: hasWebGpu ? 'WebGPU' : 'WASM',
      description:
        'Download Qwen2.5-0.5B-Instruct to run an on-device generative LLM in your browser when Chrome Built-In AI is unavailable. Decline to keep using instant Offline Synthesis.',
    });
  }, []);

  const handleConfirmConsentDownload = useCallback(async () => {
    const req = consentRequest;
    setConsentRequest(null);
    if (!req) return;

    if (req.kind === 'embedder') {
      await runIndexing(true);
    } else if (req.kind === 'llm') {
      setTelemetry((prev) => ({
        ...prev,
        download: {
          active: true,
          modelName: 'Qwen2.5-0.5B-Instruct',
          progress: 5,
          statusText: 'Initializing runtime...',
        },
      }));
      const loaded = await loadQwenLocalModel((progress) => {
        setTelemetry((prev) => ({ ...prev, download: progress }));
      });
      setTelemetry((prev) => {
        const nextTier = loaded.ok ? loaded.tier : prev.llmTier;
        return {
          ...prev,
          download: null,
          llmTier: nextTier,
          engine: deriveEngineLabel(prev.embedderMode, nextTier),
        };
      });
      if (!loaded.ok) {
        setIndexStatusText('Local LLM download unavailable; using Offline Synthesis.');
        setTimeout(() => setIndexStatusText(null), 3500);
      }
    }
  }, [consentRequest, runIndexing]);

  const handleUseOfflineFromModal = useCallback(async () => {
    const req = consentRequest;
    setConsentRequest(null);
    if (req?.kind === 'embedder') {
      await runIndexing(false);
    }
  }, [consentRequest, runIndexing]);

  const handleClearWorkspace = useCallback(async () => {
    abortControllerRef.current?.abort();
    await clearWorkspaceStorage();
    setFiles([]);
    setChunks([]);
    setSelectedFilePath(null);
    setHighlightRange(null);
    setMessages([]);
    await refreshStorageStats([], []);
    setTelemetry((prev) => ({
      ...prev,
      searchLatencyMs: null,
      tokensPerSec: null,
      indexedChunkCount: 0,
      totalChunkCount: 0,
    }));
  }, [refreshStorageStats]);

  const handleLoadSampleProject = useCallback(async () => {
    const seeded = await upsertWorkspaceFiles(DEMO_PROJECT_FILES);
    const embedded = await embedCodeChunks(seeded.chunks, Boolean(getLoadedEmbedderMode()));
    await saveChunkEmbeddings(embedded.chunks);
    setFiles(seeded.files);
    setChunks(embedded.chunks);
    setSelectedFilePath(seeded.files.find((f) => f.filePath === 'src/auth.js')?.filePath ?? seeded.files[0]?.filePath ?? null);
    await refreshStorageStats(seeded.files, embedded.chunks);
  }, [refreshStorageStats]);

  // Execute RAG retrieval + tiered streaming generation with AbortController
  const handleSendQuestion = useCallback(
    async (question: string) => {
      if (isStreaming || files.length === 0) return;

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        content: question,
        createdAt: Date.now(),
      };
      const assistantId = `a_${Date.now() + 1}`;
      const placeholderAssistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        createdAt: Date.now() + 1,
      };

      setMessages((prev) => [...prev, userMsg, placeholderAssistant]);
      setIsStreaming(true);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const searchOut = await searchCodebase(chunks, question, 5);
        const topCitations: Citation[] = searchOut.results.map((r) => ({
          filePath: r.chunk.filePath,
          startLine: r.chunk.startLine,
          endLine: r.chunk.endLine,
          label: formatCitationLabel(r.chunk.filePath, r.chunk.startLine, r.chunk.endLine),
        }));

        setTelemetry((prev) => ({
          ...prev,
          searchLatencyMs: searchOut.latencyMs,
        }));

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  citations: topCitations,
                  retrievedChunks: searchOut.results,
                  latencyMs: searchOut.latencyMs,
                }
              : m
          )
        );

        const knownFilePaths = files.map((f) => f.filePath);

        const genResult = await generateGroundedAnswer({
          query: question,
          results: searchOut.results,
          signal: controller.signal,
          onToken: (accumulatedText, speed) => {
            setTelemetry((prev) => ({ ...prev, tokensPerSec: speed }));
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: accumulatedText, tokensPerSec: speed }
                  : m
              )
            );
          },
        });

        const inlineCitations = extractUniqueCitations(genResult.text, knownFilePaths);
        const mergedCitations =
          inlineCitations.length > 0 ? inlineCitations : topCitations;

        const engineLabelMap: Record<typeof genResult.tier, string> = {
          'chrome-ai': 'Chrome AI (Gemini Nano)',
          'qwen-webgpu': 'Qwen2.5-0.5B (WebGPU)',
          'qwen-wasm': 'Qwen2.5-0.5B (WASM)',
          'offline-synthesis': 'Offline Synthesis',
        };

        setTelemetry((prev) => ({
          ...prev,
          llmTier: genResult.tier,
          engine: deriveEngineLabel(prev.embedderMode, genResult.tier),
          tokensPerSec: genResult.tokensPerSec,
        }));

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: genResult.text,
                  citations: mergedCitations,
                  engineLabel: engineLabelMap[genResult.tier],
                  tokensPerSec: genResult.tokensPerSec,
                  isStreaming: false,
                  wasAborted: genResult.aborted,
                }
              : m
          )
        );
      } finally {
        setIsStreaming(false);
        abortControllerRef.current = null;
      }
    },
    [chunks, files, isStreaming]
  );

  const handleStopStreaming = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const selectedFile = useMemo(
    () => files.find((f) => f.filePath === selectedFilePath) ?? null,
    [files, selectedFilePath]
  );

  const selectedFileChunks = useMemo(
    () => chunks.filter((c) => c.filePath === selectedFilePath),
    [chunks, selectedFilePath]
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-[#0B0E14] text-slate-900 dark:text-[#E6EDF3]">
      {/* Top Telemetry Bar */}
      <TelemetryBar
        telemetry={telemetry}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onRequestLocalLlm={() => void handleRequestLocalLlm()}
      />

      {/* Mobile Responsive Tab Bar (< lg) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="lg:hidden h-10 shrink-0 px-2 border-b border-slate-200 dark:border-[#212836] bg-slate-50 dark:bg-[#0E121A] flex items-center gap-1"
      >
        {(
          [
            { id: 'files', label: 'Files', icon: FolderTree },
            { id: 'code', label: 'Code', icon: Code2 },
            { id: 'assistant', label: 'Assistant', icon: Sparkles },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setMobilePane(id)}
            aria-current={mobilePane === id ? 'page' : undefined}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              mobilePane === id
                ? 'bg-white dark:bg-[#182030] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-[#2A3448]'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Main 3-Pane Resizable Split Workspace (Desktop) + Tabbed View (Mobile) */}
      <main
        ref={containerRef}
        className="flex-1 min-h-0 flex overflow-hidden"
      >
        {/* Left Sidebar */}
        <div
          style={{ width: undefined }}
          className={`${
            mobilePane === 'files' ? 'flex w-full' : 'hidden'
          } lg:flex lg:shrink-0 h-full`}
        >
          <div
            className="w-full h-full lg:w-[var(--sidebar-w)]"
            style={{ ['--sidebar-w' as string]: `${sidebarWidth}px` }}
          >
            <Sidebar
              files={files}
              selectedFilePath={selectedFilePath}
              storageStats={storageStats}
              isIndexing={isIndexing}
              indexStatusText={indexStatusText}
              onSelectFile={(path) => {
                setSelectedFilePath(path);
                setMobilePane('code');
              }}
              onUploadFiles={handleUploadFiles}
              onIndexCodebase={() => void handleRequestIndexCodebase()}
              onClearWorkspace={handleClearWorkspace}
              onLoadSampleProject={handleLoadSampleProject}
            />
          </div>
        </div>

        {/* Desktop Resize Handle 1 */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          onMouseDown={() => startResize('sidebar')}
          className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-indigo-500/40 active:bg-indigo-500 transition-colors"
        />

        {/* Center + Right Split Container */}
        <div className="flex-1 min-w-0 flex h-full overflow-hidden">
          {/* Center Code Viewer Pane */}
          <div
            className={`${
              mobilePane === 'code' ? 'flex w-full flex-1' : 'hidden'
            } lg:flex lg:min-w-0 lg:grow-0 lg:shrink-0 lg:basis-[var(--center-basis)] h-full`}
            style={{
              ['--center-basis' as string]: `${centerRatio}%`,
            }}
          >
            <div className="w-full h-full min-w-0">
              <CodeViewer
                file={selectedFile}
                fileChunks={selectedFileChunks}
                highlightRange={highlightRange}
                showChunkOverlay={showChunkOverlay}
                onToggleChunkOverlay={() => setShowChunkOverlay((prev) => !prev)}
              />
            </div>
          </div>

          {/* Desktop Resize Handle 2 */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize code viewer and assistant panel"
            onMouseDown={() => startResize('center')}
            className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-indigo-500/40 active:bg-indigo-500 transition-colors"
          />

          {/* Right AI Assistant Pane */}
          <div
            className={`${
              mobilePane === 'assistant' ? 'flex w-full' : 'hidden'
            } lg:flex lg:flex-1 lg:min-w-0 h-full`}
          >
            <div className="w-full h-full min-w-0">
              <AssistantPanel
                activeTab={assistantTab}
                onChangeTab={setAssistantTab}
                files={files}
                chunks={chunks}
                messages={messages}
                isStreaming={isStreaming}
                theme={theme}
                onSendQuestion={(q) => void handleSendQuestion(q)}
                onStopStreaming={handleStopStreaming}
                onClearChat={() => setMessages([])}
                onClickCitation={handleClickCitation}
              />
            </div>
          </div>
        </div>
      </main>

      {/* Explicit User Consent Modal for Local Model Downloads */}
      <ModelConsentModal
        request={consentRequest}
        onConfirmDownload={() => void handleConfirmConsentDownload()}
        onUseOffline={() => void handleUseOfflineFromModal()}
        onCancel={() => setConsentRequest(null)}
      />
    </div>
  );
}
