import { MessageSquareCode, Network } from 'lucide-react';
import type { ChatMessage, Citation, CodeChunk, StoredFile } from '../types/repolens';
import { AskCodebase } from './AskCodebase';
import { ArchitectureMap } from './ArchitectureMap';

export type AssistantTab = 'ask' | 'architecture';

interface AssistantPanelProps {
  activeTab: AssistantTab;
  onChangeTab: (tab: AssistantTab) => void;
  files: StoredFile[];
  chunks: CodeChunk[];
  messages: ChatMessage[];
  isStreaming: boolean;
  theme: 'dark' | 'light';
  onSendQuestion: (question: string) => void;
  onStopStreaming: () => void;
  onClearChat: () => void;
  onClickCitation: (citation: Citation) => void;
}

export function AssistantPanel({
  activeTab,
  onChangeTab,
  files,
  chunks,
  messages,
  isStreaming,
  theme,
  onSendQuestion,
  onStopStreaming,
  onClearChat,
  onClickCitation,
}: AssistantPanelProps) {
  const knownFilePaths = files.map((f) => f.filePath);

  return (
    <section
      aria-label="AI Assistant panel"
      className="h-full flex flex-col border-l border-slate-200 dark:border-[#212836] bg-white dark:bg-[#0B0E14] overflow-hidden"
    >
      {/* Segmented Tab Bar */}
      <div
        role="tablist"
        aria-label="Assistant views"
        className="h-10 shrink-0 px-3 border-b border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#0E121A] flex items-center gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ask'}
          onClick={() => onChangeTab('ask')}
          className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'ask'
              ? 'bg-white dark:bg-[#182030] text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200 dark:border-[#2A3448]'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          <MessageSquareCode className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Ask Codebase</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'architecture'}
          onClick={() => onChangeTab('architecture')}
          className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'architecture'
              ? 'bg-white dark:bg-[#182030] text-slate-900 dark:text-slate-100 shadow-xs border border-slate-200 dark:border-[#2A3448]'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 border border-transparent'
          }`}
        >
          <Network className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Architecture Map</span>
        </button>
      </div>

      {/* Tab Panel Body */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'ask' ? (
          <AskCodebase
            messages={messages}
            knownFilePaths={knownFilePaths}
            isStreaming={isStreaming}
            hasFiles={files.length > 0}
            onSendQuestion={onSendQuestion}
            onStopStreaming={onStopStreaming}
            onClearChat={onClearChat}
            onClickCitation={onClickCitation}
          />
        ) : (
          <ArchitectureMap files={files} chunks={chunks} theme={theme} />
        )}
      </div>
    </section>
  );
}
