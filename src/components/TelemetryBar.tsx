import { Cpu, Moon, Sun, Sparkles } from 'lucide-react';
import type { TelemetryState } from '../types/repolens';

interface TelemetryBarProps {
  telemetry: TelemetryState;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onRequestLocalLlm: () => void;
}

export function TelemetryBar({
  telemetry,
  theme,
  onToggleTheme,
  onRequestLocalLlm,
}: TelemetryBarProps) {
  const latencyDisplay =
    telemetry.searchLatencyMs !== null ? `${telemetry.searchLatencyMs.toFixed(1)} ms` : '—';
  const speedDisplay =
    telemetry.tokensPerSec !== null ? `${telemetry.tokensPerSec.toFixed(1)} tok/s` : '—';

  const canOfferQwen =
    telemetry.llmTier === 'offline-synthesis' && !telemetry.download?.active;

  return (
    <header className="h-12 shrink-0 flex items-center justify-between gap-4 px-4 border-b border-slate-200 dark:border-[#212836] bg-white dark:bg-[#0D1117] select-none">
      {/* Zone 1: Brand wordmark */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div
          className="w-6 h-6 rounded-md bg-indigo-600 dark:bg-indigo-500 flex items-center justify-center text-white text-xs font-bold tracking-tight"
          aria-hidden="true"
        >
          RL
        </div>
        <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
          RepoLens
        </span>
      </div>

      {/* Zone 2: Live Telemetry & Model Download Progress */}
      <div
        className="flex-1 min-w-0 flex items-center justify-center overflow-hidden"
        aria-label="Local AI Engine Telemetry"
      >
        {telemetry.download?.active ? (
          <div
            className="flex items-center gap-3 w-full max-w-md"
            role="progressbar"
            aria-valuenow={telemetry.download.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Downloading ${telemetry.download.modelName}`}
          >
            <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400 truncate max-w-[200px]">
              {telemetry.download.modelName}: {telemetry.download.statusText}
            </span>
            <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-150"
                style={{ width: `${Math.max(4, telemetry.download.progress)}%` }}
              />
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
              {telemetry.download.progress}%
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 overflow-x-auto no-scrollbar whitespace-nowrap">
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-medium">
              <Cpu className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>Engine:</span>
              <span data-testid="telemetry-engine">{telemetry.engine}</span>
            </span>

            <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>

            <span className="hidden sm:inline">
              Search:{' '}
              <span
                className="text-slate-800 dark:text-slate-200"
                data-testid="telemetry-latency"
              >
                {latencyDisplay}
              </span>
            </span>

            <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>

            <span className="hidden md:inline">
              Gen:{' '}
              <span
                className="text-slate-800 dark:text-slate-200"
                data-testid="telemetry-speed"
              >
                {speedDisplay}
              </span>
            </span>

            <span className="hidden lg:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>

            <span className="hidden lg:inline">
              Chunks:{' '}
              <span className="text-slate-800 dark:text-slate-200">
                {telemetry.indexedChunkCount}/{telemetry.totalChunkCount}
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Zone 3: Local LLM upgrade + Theme toggle */}
      <div className="flex items-center gap-2 shrink-0">
        {canOfferQwen && (
          <button
            type="button"
            onClick={onRequestLocalLlm}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#161B26] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Download Qwen2.5-0.5B-Instruct locally in browser"
          >
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
            <span>Load Local LLM</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="w-8 h-8 rounded-md flex items-center justify-center border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Moon className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
