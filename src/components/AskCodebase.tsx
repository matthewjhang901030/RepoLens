import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Code2, Square, Trash2 } from 'lucide-react';
import type { ChatMessage, Citation } from '../types/repolens';
import { parseInlineCitations } from '../rag/citations';

interface AskCodebaseProps {
  messages: ChatMessage[];
  knownFilePaths: string[];
  isStreaming: boolean;
  hasFiles: boolean;
  onSendQuestion: (question: string) => void;
  onStopStreaming: () => void;
  onClearChat: () => void;
  onClickCitation: (citation: Citation) => void;
}

const STARTER_PROMPTS = [
  'How are JWT tokens verified and what errors can be thrown?',
  'Explain how sliding-window rate limiting and admin bypass work.',
  'Which endpoints require editor or admin roles in router.js?',
];

function renderInlineFormatting(text: string) {
  // Renders inline **bold** and `code` segments safely via React elements (no raw HTML)
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-100 dark:bg-[#19202E] font-mono text-[11.5px] text-indigo-700 dark:text-indigo-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function StreamedResponseBody({
  content,
  knownFilePaths,
  onClickCitation,
}: {
  content: string;
  knownFilePaths: string[];
  onClickCitation: (citation: Citation) => void;
}) {
  const lines = content.split('\n');

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-700 dark:text-slate-200">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) {
          return <div key={lineIdx} className="h-1" />;
        }

        const isBullet = line.trimStart().startsWith('- ');
        const cleanLine = isBullet ? line.trimStart().slice(2) : line;
        const segments = parseInlineCitations(cleanLine, knownFilePaths);

        const rendered = segments.map((seg, sIdx) => {
          if (seg.type === 'citation') {
            return (
              <button
                key={sIdx}
                type="button"
                onClick={() => onClickCitation(seg.citation)}
                title={`Jump to ${seg.citation.filePath} lines ${seg.citation.startLine}-${seg.citation.endLine}`}
                className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 font-mono text-[11px] leading-none align-baseline transition-colors cursor-pointer"
              >
                {seg.citation.label}
              </button>
            );
          }
          return <span key={sIdx}>{renderInlineFormatting(seg.text)}</span>;
        });

        if (isBullet) {
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-1">
              <span className="text-slate-400 dark:text-slate-500 select-none">•</span>
              <span className="flex-1 break-words">{rendered}</span>
            </div>
          );
        }

        return (
          <p key={lineIdx} className="break-words">
            {rendered}
          </p>
        );
      })}
    </div>
  );
}

export function AskCodebase({
  messages,
  knownFilePaths,
  isStreaming,
  hasFiles,
  onSendQuestion,
  onStopStreaming,
  onClearChat,
  onClickCitation,
}: AskCodebaseProps) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming || !hasFiles) return;
    setInput('');
    onSendQuestion(trimmed);
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-white dark:bg-[#0B0E14]">
      {/* Chat Transcript */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col justify-center max-w-md mx-auto py-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ask anything about the loaded codebase
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Questions retrieve the top 5 matching chunks via local cosine similarity and ground every answer in exact clickable line citations.
            </p>

            <div className="mt-4 space-y-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!hasFiles || isStreaming}
                  onClick={() => onSendQuestion(prompt)}
                  className="w-full text-left px-3 py-2.5 text-xs rounded-lg border border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#111622] text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500/50 hover:bg-slate-100/70 dark:hover:bg-[#161D2C] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed bg-indigo-600 text-white">
                    {msg.content}
                  </div>
                </div>
              );
            }

            return (
              <article
                key={msg.id}
                aria-label="Assistant response"
                className="space-y-2.5 pb-4 border-b border-slate-100 dark:border-[#1A202E] last:border-b-0"
              >
                {/* Clickable Source Pills Above the Answer */}
                {msg.citations && msg.citations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="Retrieved code sources">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
                      <Code2 className="w-3 h-3" aria-hidden="true" />
                      <span>Sources</span>
                    </span>
                    {msg.citations.map((cit) => (
                      <button
                        key={`${cit.filePath}:${cit.startLine}-${cit.endLine}`}
                        type="button"
                        onClick={() => onClickCitation(cit)}
                        className="inline-flex items-center px-2 py-0.5 rounded border border-slate-200 dark:border-[#283246] bg-slate-50 dark:bg-[#131926] text-slate-700 dark:text-indigo-300 hover:border-indigo-400 dark:hover:border-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 font-mono text-[11px] transition-colors cursor-pointer"
                      >
                        {cit.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Streamed Response with Inline Clickable Citations */}
                <StreamedResponseBody
                  content={msg.content || (msg.isStreaming ? 'Searching local chunks...' : '')}
                  knownFilePaths={knownFilePaths}
                  onClickCitation={onClickCitation}
                />

                {/* Quiet Unboxed Execution Metadata */}
                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 pt-0.5">
                  {msg.engineLabel && <span>{msg.engineLabel}</span>}
                  {msg.latencyMs !== undefined && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Retrieval {msg.latencyMs.toFixed(1)} ms</span>
                    </>
                  )}
                  {msg.tokensPerSec !== undefined && msg.tokensPerSec > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{msg.tokensPerSec.toFixed(1)} tok/s</span>
                    </>
                  )}
                  {msg.wasAborted && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-600 dark:text-amber-400">Stopped</span>
                    </>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Prompt Composer */}
      <div className="shrink-0 p-3 border-t border-slate-200 dark:border-[#212836] bg-slate-50/70 dark:bg-[#0D111A]">
        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <div className="flex-1 relative">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              disabled={!hasFiles}
              placeholder={
                hasFiles
                  ? 'Ask about functions, auth flow, config, or routes...'
                  : 'Upload code files to start querying...'
              }
              aria-label="Ask codebase question"
              className="w-full resize-none rounded-lg border border-slate-200 dark:border-[#263042] bg-white dark:bg-[#111622] px-3 py-2 text-xs leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 disabled:opacity-50"
            />
          </div>

          <div className="flex flex-col gap-1.5 shrink-0">
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop generation"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-500 text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!hasFiles || !input.trim()}
                aria-label="Send question"
                className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ask</span>
              </button>
            )}

            {messages.length > 0 && !isStreaming && (
              <button
                type="button"
                onClick={onClearChat}
                aria-label="Clear chat history"
                className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md hover:bg-slate-200/60 dark:hover:bg-[#1B2231] transition-colors cursor-pointer"
                title="Clear conversation"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
