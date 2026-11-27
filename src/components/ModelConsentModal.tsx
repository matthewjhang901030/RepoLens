import { Cpu, Download, ShieldCheck, X } from 'lucide-react';
import type { ConsentRequest } from '../types/repolens';

interface ModelConsentModalProps {
  request: ConsentRequest | null;
  onConfirmDownload: () => void;
  onUseOffline: () => void;
  onCancel: () => void;
}

export function ModelConsentModal({
  request,
  onConfirmDownload,
  onUseOffline,
  onCancel,
}: ModelConsentModalProps) {
  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-consent-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-[#263042] bg-white dark:bg-[#111622] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#212836] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download className="w-4 h-4 text-indigo-500" aria-hidden="true" />
            <h2
              id="model-consent-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Download Local AI Model
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close download dialog"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {request.description}
          </p>

          <div className="rounded-lg border border-slate-200 dark:border-[#232B3B] bg-slate-50 dark:bg-[#0D111A] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Model</span>
              <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                {request.modelId}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">One-time Download Size</span>
              <span className="font-mono tabular-nums font-medium text-indigo-600 dark:text-indigo-400">
                {request.sizeLabel}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Execution Runtime</span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-800 dark:text-slate-200">
                <Cpu className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                {request.deviceTarget} (Browser Cache)
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              100% browser-native. Weights are cached locally and your source code never leaves your device.
            </span>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#0D111A] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onUseOffline}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] transition-colors cursor-pointer"
          >
            {request.kind === 'embedder' ? 'Use Instant Offline Index' : 'Keep Offline Synthesis'}
          </button>
          <button
            type="button"
            onClick={onConfirmDownload}
            className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
          >
            Download ({request.sizeLabel})
          </button>
        </div>
      </div>
    </div>
  );
}
