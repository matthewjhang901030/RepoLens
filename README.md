# RepoLens
<img width="2325" height="1262" alt="image" src="https://github.com/user-attachments/assets/58937943-9277-42d3-8b07-b11d5756f6a7" />

**100% browser-native, local-first AI codebase explorer with client-side semantic vector search, line-level citation jumping, and auto-generated architecture maps.**

[![React](https://img.shields.io/badge/React-19-20232A?style=flat&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![WebGPU](https://img.shields.io/badge/WebGPU-Accelerated-6366F1?style=flat)](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)
[![Transformers.js](https://img.shields.io/badge/Transformers.js-v3_ONNX-FF9D00?style=flat&logo=huggingface&logoColor=white)](https://huggingface.co/docs/transformers.js)
[![Local-First RAG](https://img.shields.io/badge/Architecture-Local--First_RAG-10B981?style=flat)](#system-architecture)

RepoLens brings semantic code intelligence directly into the browser without a backend server, API keys, or external code uploads. Drop in any local repository folder or explore the pre-loaded starter project to inspect overlapping code chunks, run cosine-similarity vector retrieval, stream grounded explanations with clickable line citations, and visualize module dependencies as interactive Mermaid diagrams.

---

## Key Features

- **Zero-Backend Privacy & Persistent IndexedDB Vector Store**
  All uploaded files, smart code chunks (~40 lines with 8-line overlap), and `Float32Array` embeddings are persisted locally in IndexedDB (`src/store/idb.ts`). Content hashing (`FNV-1a`) skips re-embedding unchanged files, while `node_modules`, `.git`, and binary assets are automatically filtered out.
- **Hybrid WebGPU / WASM Semantic Search**
  Runs `Xenova/all-MiniLM-L6-v2` directly in the browser via `@huggingface/transformers` (`src/rag/embedder.ts`) with WebGPU acceleration and automatic WASM fallback. Explicit user consent (~23 MB) is requested before downloading model weights, accompanied by a live progress bar in the telemetry header and non-blocking batched embedding. If declined or offline, a deterministic 384-d lexical vector fallback ensures instant cosine-similarity retrieval with `performance.now()` latency telemetry.
- **Tiered Browser-Side LLM & Line-Level Citation Jumping**
  Answers are grounded in the top 5 retrieved code chunks using a 3-tier local inference cascade (`src/rag/generator.ts`):
  1. **Tier 1 — Chrome Built-In AI (`LanguageModel` / Gemini Nano)** when available in the browser.
  2. **Tier 2 — On-Device `Qwen/Qwen2.5-0.5B-Instruct`** via Transformers.js (opt-in consent + download progress bar).
  3. **Tier 3 — Smart Offline Synthesis** summarizing matched symbols, signatures, and line ranges so Q&A remains fast and reliable offline.
  Every response streams tokens with live `tokens/s` telemetry, an `AbortController`-wired **Stop** button, and clickable `[filePath:startLine-endLine]` citation buttons both above and inline inside the answer that smoothly scroll to and highlight the exact line range in the Code Viewer.
- **Auto Mermaid Architecture Diagrams**
  Analyzes the workspace file tree, ES/CommonJS/Python imports, exported symbols, and chunk summaries (`src/rag/mermaidBuilder.ts`) to synthesize valid `graph TD` Mermaid flowcharts (`src/components/ArchitectureMap.tsx`). Includes syntax sanitization and auto-repair for special characters, interactive zoom/pan controls, source inspection, **Copy Mermaid Code**, and **Export SVG**.
- **Linear / VS Code 3-Pane Split Workspace**
  Drag-resizable desktop split panes (collapsible Explorer sidebar, syntax-highlighted Code Viewer with toggleable **Chunk Boundary Overlay**, and tabbed AI Assistant panel) plus responsive mobile navigation tabs and a high-contrast Dark / Light mode switch.

---

## System Architecture

```mermaid
graph TD
  User["Developer Browser (Zero Backend)"] --> Upload["Drag-and-Drop / Folder Upload (webkitdirectory)"]
  Upload --> Chunker["Smart Code Chunker (src/rag/chunker.ts)<br/>~40 lines · 8-line overlap · FNV-1a hash"]
  Chunker --> IDB[("IndexedDB Store (src/store/idb.ts)<br/>Files · Chunks · Float32Array Vectors")]

  Chunker --> Embedder["Client-Side Embedder (src/rag/embedder.ts)<br/>all-MiniLM-L6-v2 (WebGPU → WASM → Lexical Fallback)"]
  Embedder --> IDB

  Query["Ask Codebase Prompt"] --> Search["Cosine Similarity Search (topK = 5)<br/>Exact latency via performance.now()"]
  IDB --> Search
  Embedder --> Search

  Search --> Context["Strict Grounding Prompt + CONTEXT Block"]
  Context --> Tier1{"Tier 1: Chrome LanguageModel<br/>(Gemini Nano)?"}
  Tier1 -->|Available| Stream["Token Stream + AbortController<br/>Live tokens/s Telemetry"]
  Tier1 -->|Unavailable| Tier2{"Tier 2: Qwen2.5-0.5B-Instruct<br/>(Opt-In WebGPU / WASM)?"}
  Tier2 -->|Loaded| Stream
  Tier2 -->|Declined / Offline| Tier3["Tier 3: Smart Offline Synthesis<br/>Symbol & Line-Range Grounding"]
  Tier3 --> Stream

  Stream --> Citations["Clickable Citations [file:L10-L45]"]
  Citations --> Viewer["Code Viewer highlightLines() + Chunk Overlay"]

  IDB --> ArchAnalyzer["Dependency & Symbol Analyzer (src/rag/mermaidBuilder.ts)<br/>Sanitizer + Auto-Repair"]
  ArchAnalyzer --> MermaidUI["Architecture Map (Mermaid.js)<br/>Zoom / Pan · Copy Code · Export SVG"]
```

---

## Project Structure

```text
src/
├── components/
│   ├── TelemetryBar.tsx       # Active AI engine status, search latency, tok/s, download progress, theme toggle
│   ├── Sidebar.tsx            # Folder/file dropzone, collapsible file tree, filter, IndexedDB meter
│   ├── CodeViewer.tsx         # Syntax highlighting, line numbers, Chunk Boundary Overlay, highlightLines()
│   ├── AssistantPanel.tsx     # Tab container for Ask Codebase & Architecture Map
│   ├── AskCodebase.tsx        # Streaming chat UI, Stop button, top + inline clickable citation buttons
│   ├── ArchitectureMap.tsx    # Mermaid.js diagram renderer, zoom/pan viewport, Copy Code & Export SVG
│   └── ModelConsentModal.tsx  # Explicit download size consent dialog for MiniLM & Qwen models
├── rag/
│   ├── chunker.ts             # 40-line overlapping chunker, binary/node_modules filter, FNV-1a hashing
│   ├── similarity.ts          # Cosine similarity, L2 normalization, 384-d local lexical vectors
│   ├── embedder.ts            # Xenova/all-MiniLM-L6-v2 WebGPU/WASM pipeline & batched indexing
│   ├── generator.ts           # 3-tier local LLM orchestrator (Chrome AI → Qwen2.5 → Offline Synthesis)
│   ├── citations.ts           # Inline [filePath:startLine-endLine] parser & deduplicator
│   ├── mermaidBuilder.ts      # Import/export graph extractor + Mermaid syntax sanitizer/auto-repair
│   └── core.test.ts           # Deterministic node:test unit suite for RAG & Mermaid modules
├── store/
│   └── idb.ts                 # IndexedDB wrapper persisting files, chunks, and Float32Array embeddings
├── utils/
│   └── syntaxHighlight.ts     # Lightweight multi-language syntax tokenizer (JS/TS/TSX/PY/HTML/CSS/JSON/MD)
├── data/
│   └── demoProject.ts         # Pre-loaded 3-file JavaScript API & auth starter workspace
└── types/
    └── repolens.ts            # Shared TypeScript domain interfaces
```

---

## Local Setup

### Prerequisites
- **Node.js** 20+ and **npm**
- A modern browser (Chrome / Edge recommended for WebGPU acceleration and optional Chrome Built-In AI)

### Install & Run

```bash
# 1. Install dependencies
npm install

# 2. Start the local development server on http://localhost:3000
npm run dev
```

### Verification Commands

```bash
# Run deterministic unit tests for chunking, cosine search, citations, and Mermaid sanitization
npx tsx --test src/rag/core.test.ts

# Type-check with TypeScript
npm run lint

# Build production bundle
npm run build
```

---

## First-Run Walkthrough

1. Open `http://localhost:3000` — RepoLens automatically loads a realistic 3-file JavaScript API and auth project (`config/service.json`, `src/auth.js`, `src/router.js`) into IndexedDB so you can test every feature immediately.
2. Click any starter prompt in **Ask Codebase** (or type your own question) to watch local retrieval latency, token streaming, and inline clickable citations (`router.js:L1-L39`). Click any citation to jump directly to the highlighted line range in the Code Viewer.
3. Toggle **Chunk Overlay** in the Code Viewer header to inspect overlapping chunk boundaries and vector readiness.
4. Switch to the **Architecture Map** tab and click **Generate Diagram** to visualize module dependencies, pan/zoom the graph, or export an SVG.
5. Click **Index Codebase** or **Load Local LLM** to optionally download browser-cached `all-MiniLM-L6-v2` (~23 MB) or `Qwen2.5-0.5B-Instruct` (~350 MB) weights after explicit confirmation.
