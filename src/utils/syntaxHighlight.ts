import type { SupportedLanguage } from '../types/repolens';

export type TokenKind =
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'function'
  | 'type'
  | 'property'
  | 'operator'
  | 'punctuation'
  | 'plain';

export interface SyntaxToken {
  kind: TokenKind;
  value: string;
}

const JS_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'async', 'await', 'function', 'return',
  'const', 'let', 'var', 'if', 'else', 'for', 'while', 'switch', 'case', 'break',
  'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends',
  'constructor', 'super', 'this', 'typeof', 'instanceof', 'in', 'of', 'true',
  'false', 'null', 'undefined', 'interface', 'type', 'enum', 'implements', 'public',
  'private', 'protected', 'readonly', 'as',
]);

const PY_KEYWORDS = new Set([
  'import', 'from', 'as', 'def', 'class', 'return', 'async', 'await', 'if', 'elif',
  'else', 'for', 'while', 'in', 'not', 'and', 'or', 'try', 'except', 'finally',
  'raise', 'with', 'yield', 'pass', 'break', 'continue', 'True', 'False', 'None',
  'lambda', 'global', 'nonlocal', 'assert',
]);

/**
 * Tokenizes a single line of code into semantic syntax spans for lightweight, crisp rendering.
 */
export function tokenizeLine(line: string, language: SupportedLanguage): SyntaxToken[] {
  if (!line) return [{ kind: 'plain', value: '' }];

  if (language === 'json') {
    return tokenizeJsonLine(line);
  }

  if (language === 'markdown') {
    return tokenizeMarkdownLine(line);
  }

  if (language === 'html') {
    return tokenizeHtmlLine(line);
  }

  const keywords = language === 'python' ? PY_KEYWORDS : JS_KEYWORDS;
  const commentPrefix = language === 'python' ? '#' : '//';
  const tokens: SyntaxToken[] = [];

  let i = 0;
  const len = line.length;

  // Handle single-line block comment lines like ` * comment` or `/**`
  const trimmed = line.trimStart();
  if (
    language !== 'python' &&
    (trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('*/'))
  ) {
    return [{ kind: 'comment', value: line }];
  }

  while (i < len) {
    // Line comment
    if (line.startsWith(commentPrefix, i)) {
      tokens.push({ kind: 'comment', value: line.slice(i) });
      break;
    }

    const ch = line[i];

    // Whitespace
    if (/\s/.test(ch)) {
      let start = i;
      while (i < len && /\s/.test(line[i])) i++;
      tokens.push({ kind: 'plain', value: line.slice(start, i) });
      continue;
    }

    // Strings ('...', "...", `...`)
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      let start = i;
      i++;
      while (i < len) {
        if (line[i] === '\\' && i + 1 < len) {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ kind: 'string', value: line.slice(start, i) });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let start = i;
      while (i < len && /[0-9a-fA-Fx._]/.test(line[i])) i++;
      tokens.push({ kind: 'number', value: line.slice(start, i) });
      continue;
    }

    // Identifiers / Keywords / Functions / Types
    if (/[A-Za-z_$]/.test(ch)) {
      let start = i;
      while (i < len && /[A-Za-z0-9_$]/.test(line[i])) i++;
      const word = line.slice(start, i);

      // Peek ahead for function call `foo(`
      let peek = i;
      while (peek < len && line[peek] === ' ') peek++;

      if (keywords.has(word)) {
        tokens.push({ kind: 'keyword', value: word });
      } else if (line[peek] === '(') {
        tokens.push({ kind: 'function', value: word });
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
        tokens.push({ kind: 'type', value: word });
      } else {
        tokens.push({ kind: 'plain', value: word });
      }
      continue;
    }

    // Operators
    if (/[=+\-*/<>!&|?:]/.test(ch)) {
      let start = i;
      while (i < len && /[=+\-*/<>!&|?:]/.test(line[i])) i++;
      tokens.push({ kind: 'operator', value: line.slice(start, i) });
      continue;
    }

    // Punctuation
    tokens.push({ kind: 'punctuation', value: ch });
    i++;
  }

  return tokens;
}

function tokenizeJsonLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const regex = /("([^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:]/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ kind: 'plain', value: line.slice(lastIdx, match.index) });
    }
    if (match[1]) {
      if (match[3]) {
        tokens.push({ kind: 'property', value: match[1] });
        tokens.push({ kind: 'punctuation', value: match[3] });
      } else {
        tokens.push({ kind: 'string', value: match[1] });
      }
    } else if (match[4]) {
      tokens.push({ kind: 'keyword', value: match[4] });
    } else if (/^-?\d/.test(match[0])) {
      tokens.push({ kind: 'number', value: match[0] });
    } else {
      tokens.push({ kind: 'punctuation', value: match[0] });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    tokens.push({ kind: 'plain', value: line.slice(lastIdx) });
  }
  return tokens;
}

function tokenizeMarkdownLine(line: string): SyntaxToken[] {
  if (/^#{1,6}\s/.test(line)) {
    return [{ kind: 'keyword', value: line }];
  }
  if (/^\s*```/.test(line)) {
    return [{ kind: 'comment', value: line }];
  }
  return [{ kind: 'plain', value: line }];
}

function tokenizeHtmlLine(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const regex = /(<\/?[a-zA-Z0-9-]+|\/?>)|([a-zA-Z-]+)(=)("[^"]*"|'[^']*')/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ kind: 'plain', value: line.slice(lastIdx, match.index) });
    }
    if (match[1]) {
      tokens.push({ kind: 'keyword', value: match[1] });
    } else if (match[2]) {
      tokens.push({ kind: 'property', value: match[2] });
      tokens.push({ kind: 'operator', value: match[3] });
      tokens.push({ kind: 'string', value: match[4] });
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < line.length) {
    tokens.push({ kind: 'plain', value: line.slice(lastIdx) });
  }
  return tokens;
}
