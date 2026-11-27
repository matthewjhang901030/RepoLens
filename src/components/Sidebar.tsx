import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  FolderUp,
  HardDrive,
  Search,
  Trash2,
  Upload,
  X,
  RotateCcw,
} from 'lucide-react';
import type { StorageStats, StoredFile } from '../types/repolens';
import { formatBytes } from '../store/idb';

interface SidebarProps {
  files: StoredFile[];
  selectedFilePath: string | null;
  storageStats: StorageStats;
  isIndexing: boolean;
  indexStatusText: string | null;
  onSelectFile: (filePath: string) => void;
  onUploadFiles: (files: FileList | File[]) => Promise<void>;
  onIndexCodebase: () => void;
  onClearWorkspace: () => Promise<void>;
  onLoadSampleProject: () => Promise<void>;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
  file?: StoredFile;
}

function buildFileTree(files: StoredFile[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const file of files) {
    const parts = file.filePath.split('/');
    let currentLevel = root;
    let currentPath = '';

    parts.forEach((part, idx) => {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = idx === parts.length - 1;
      let node = currentLevel.find((n) => n.name === part && n.isDir === !isLast);

      if (!node) {
        node = {
          name: part,
          path: currentPath,
          isDir: !isLast,
          children: [],
          file: isLast ? file : undefined,
        };
        currentLevel.push(node);
      }

      currentLevel = node.children;
    });
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    nodes.forEach((n) => {
      if (n.children.length > 0) sortNodes(n.children);
    });
    return nodes;
  };

  return sortNodes(root);
}

function renderFileIcon(filePath: string) {
  if (filePath.endsWith('.json')) {
    return <FileJson className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" aria-hidden="true" />;
  }
  if (filePath.endsWith('.md')) {
    return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />;
  }
  return <FileCode2 className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" aria-hidden="true" />;
}

export function Sidebar({
  files,
  selectedFilePath,
  storageStats,
  isIndexing,
  indexStatusText,
  onSelectFile,
  onUploadFiles,
  onIndexCodebase,
  onClearWorkspace,
  onLoadSampleProject,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.filePath.toLowerCase().includes(q));
  }, [files, searchQuery]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  const toggleDir = (dirPath: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);

    const droppedFiles: File[] = [];
    const items = e.dataTransfer.items;

    if (items && items.length > 0) {
      const readEntry = async (entry: FileSystemEntry, prefix = ''): Promise<void> => {
        if (entry.isFile) {
          await new Promise<void>((resolve) => {
            (entry as FileSystemFileEntry).file(
              (file) => {
                const relPath = prefix ? `${prefix}/${file.name}` : file.name;
                Object.defineProperty(file, 'webkitRelativePath', {
                  value: relPath,
                  configurable: true,
                });
                droppedFiles.push(file);
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          const dirName = entry.name;
          if (dirName === 'node_modules' || dirName === '.git') return;
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          await new Promise<void>((resolve) => {
            const readBatch = () => {
              reader.readEntries(
                async (entries) => {
                  if (entries.length === 0) {
                    resolve();
                    return;
                  }
                  const nextPrefix = prefix ? `${prefix}/${dirName}` : dirName;
                  for (const child of entries) {
                    await readEntry(child, nextPrefix);
                  }
                  readBatch();
                },
                () => resolve()
              );
            };
            readBatch();
          });
        }
      };

      const entries: FileSystemEntry[] = [];
      for (let i = 0; i < items.length; i++) {
        const entry = items[i].webkitGetAsEntry?.();
        if (entry) entries.push(entry);
      }

      if (entries.length > 0) {
        for (const entry of entries) {
          await readEntry(entry);
        }
        if (droppedFiles.length > 0) {
          await onUploadFiles(droppedFiles);
          return;
        }
      }
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await onUploadFiles(e.dataTransfer.files);
    }
  };

  const renderNodes = (nodes: TreeNode[], depth = 0) => {
    return nodes.map((node) => {
      if (node.isDir) {
        const isCollapsed = Boolean(collapsedDirs[node.path]) && !searchQuery.trim();
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleDir(node.path)}
              aria-expanded={!isCollapsed}
              style={{ paddingLeft: `${10 + depth * 14}px` }}
              className="w-full flex items-center gap-1.5 pr-2 py-1.5 text-left text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] rounded-md transition-colors cursor-pointer"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              )}
              {isCollapsed ? (
                <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {!isCollapsed && <div>{renderNodes(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const isSelected = selectedFilePath === node.path;
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => onSelectFile(node.path)}
          aria-current={isSelected ? 'page' : undefined}
          style={{ paddingLeft: `${26 + depth * 14}px` }}
          className={`w-full flex items-center justify-between gap-2 pr-2.5 py-1.5 text-left text-xs rounded-md transition-colors cursor-pointer ${
            isSelected
              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-medium'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26]'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {renderFileIcon(node.path)}
            <span className="truncate">{node.name}</span>
          </span>
          {node.file && (
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
              {node.file.lineCount}L
            </span>
          )}
        </button>
      );
    });
  };

  const usagePercent = Math.min(
    100,
    Math.max(
      storageStats.usedBytes > 0 ? 2 : 0,
      Math.round((storageStats.usedBytes / Math.max(1, storageStats.quotaBytes)) * 100)
    )
  );

  return (
    <aside
      aria-label="Workspace explorer"
      className="h-full flex flex-col bg-slate-50/70 dark:bg-[#0E121A] border-r border-slate-200 dark:border-[#212836] overflow-hidden"
    >
      {/* Hidden native inputs for file & directory upload */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".js,.mjs,.cjs,.jsx,.ts,.tsx,.py,.html,.htm,.css,.scss,.json,.md,.markdown"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onUploadFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onUploadFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Drag-and-Drop Upload Zone */}
      <div className="p-3 border-b border-slate-200 dark:border-[#212836]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => void handleDrop(e)}
          className={`rounded-lg border border-dashed p-3 transition-colors ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/10'
              : 'border-slate-300 dark:border-[#2A3346] bg-white dark:bg-[#111622]'
          }`}
        >
          <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Drop folder or code files
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            JS, TS, TSX, PY, HTML, CSS, JSON, MD
          </p>
          <div className="mt-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] bg-slate-50 dark:bg-[#161C29] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1D2433] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Folder</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] bg-slate-50 dark:bg-[#161C29] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1D2433] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Files</span>
            </button>
          </div>
        </div>

        {/* File Filter Search */}
        <div className="mt-2.5 relative">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter files"
            className="w-full pl-8 pr-7 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#263042] bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear file filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible File Tree */}
      <div className="flex-1 overflow-y-auto px-2 py-2" data-testid="file-tree">
        <div className="flex items-center justify-between px-2 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>Explorer</span>
          <span className="font-mono tabular-nums">{files.length} files</span>
        </div>

        {files.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Workspace is empty. Drop source files above or restore the starter project.
            </p>
            <button
              type="button"
              onClick={() => void onLoadSampleProject()}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load Sample Project</span>
            </button>
          </div>
        ) : filteredFiles.length === 0 ? (
          <p className="px-3 py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
            No files match &ldquo;{searchQuery}&rdquo;
          </p>
        ) : (
          <nav aria-label="Workspace files" className="space-y-0.5">
            {renderNodes(tree)}
          </nav>
        )}
      </div>

      {/* IndexedDB Storage Meter & Primary Workspace Actions */}
      <div className="p-3 border-t border-slate-200 dark:border-[#212836] bg-white/70 dark:bg-[#0B0F16] space-y-2.5">
        {/* IndexedDB Storage Meter */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="w-3 h-3 text-slate-400" aria-hidden="true" />
              <span>IndexedDB</span>
            </span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300" data-testid="storage-meter">
              {formatBytes(storageStats.usedBytes)} / {formatBytes(storageStats.quotaBytes)}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-indigo-500 transition-all duration-300"
              style={{ width: `${usagePercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
            <span>{storageStats.chunkCount} chunks</span>
            <span>{storageStats.embeddedChunkCount} embedded</span>
          </div>
        </div>

        {indexStatusText && (
          <p className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 truncate">
            {indexStatusText}
          </p>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            disabled={files.length === 0 || isIndexing}
            onClick={onIndexCodebase}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isIndexing ? 'Indexing Codebase...' : 'Index Codebase'}</span>
          </button>

          {confirmClear ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  setConfirmClear(false);
                  await onClearWorkspace();
                }}
                className="flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161B26] transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={files.length === 0}
              onClick={() => setConfirmClear(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#263042] text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-500/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Workspace</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
