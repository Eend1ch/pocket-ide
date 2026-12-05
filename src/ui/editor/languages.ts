import { StreamLanguage } from '@codemirror/language';
import type { Extension } from '@codemirror/state';

export type EditorLang =
  | 'html'
  | 'css'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'cpp'
  | 'text';

type LoaderKey =
  | 'html'
  | 'css'
  | 'js'
  | 'jsx'
  | 'ts'
  | 'tsx'
  | 'py'
  | 'cpp'
  | 'json';

interface JsonStreamState {
  stack: Array<'object' | 'array'>;
  expectValue: boolean;
}

const jsonStreamLanguage = StreamLanguage.define<JsonStreamState>({
  name: 'json',
  startState: () => ({
    stack: [],
    expectValue: true,
  }),
  copyState: (state) => ({
    stack: [...state.stack],
    expectValue: state.expectValue,
  }),
  token(stream, state) {
    if (stream.eatSpace()) {
      return null;
    }

    const ch = stream.peek();
    if (ch === undefined) {
      return null;
    }

    if (ch === '{') {
      stream.next();
      state.stack.push('object');
      state.expectValue = false;
      return 'brace';
    }

    if (ch === '}') {
      stream.next();
      state.stack.pop();
      state.expectValue = false;
      return 'brace';
    }

    if (ch === '[') {
      stream.next();
      state.stack.push('array');
      state.expectValue = true;
      return 'squareBracket';
    }

    if (ch === ']') {
      stream.next();
      state.stack.pop();
      state.expectValue = false;
      return 'squareBracket';
    }

    if (ch === ':') {
      stream.next();
      state.expectValue = true;
      return 'punctuation';
    }

    if (ch === ',') {
      stream.next();
      const top = state.stack[state.stack.length - 1];
      state.expectValue = top !== 'object';
      return 'punctuation';
    }

    if (ch === '"') {
      stream.next();
      let escaped = false;
      while (!stream.eol()) {
        const next = stream.next();
        if (escaped) {
          escaped = false;
        } else if (next === '\\') {
          escaped = true;
        } else if (next === '"') {
          break;
        }
      }
      const inObject = state.stack[state.stack.length - 1] === 'object';
      if (inObject && !state.expectValue) {
        return 'propertyName';
      }
      return 'string';
    }

    if (stream.match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)) {
      return 'number';
    }

    if (stream.match(/^(?:true|false)\b/)) {
      return 'bool';
    }

    if (stream.match(/^null\b/)) {
      return 'null';
    }

    stream.next();
    return null;
  },
});

const extensionCache = new Map<LoaderKey, Promise<Extension>>();

export function getFileExtension(filePath: string): string {
  const clean = filePath.split(/[?#]/)[0] ?? '';
  const lastSlash = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const dot = base.lastIndexOf('.');
  if (dot < 0) {
    return '';
  }
  return base.slice(dot).toLowerCase();
}

export function detectEditorLang(filePath: string): EditorLang {
  switch (getFileExtension(filePath)) {
    case '.html':
    case '.htm':
      return 'html';
    case '.css':
      return 'css';
    case '.js':
    case '.mjs':
    case '.cjs':
    case '.jsx':
      return 'javascript';
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.py':
      return 'python';
    case '.c':
    case '.h':
    case '.cpp':
    case '.cc':
    case '.cxx':
    case '.hpp':
      return 'cpp';
    default:
      return 'text';
  }
}

function getLoaderKey(filePath: string): LoaderKey | null {
  switch (getFileExtension(filePath)) {
    case '.html':
    case '.htm':
      return 'html';
    case '.css':
      return 'css';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'js';
    case '.jsx':
      return 'jsx';
    case '.ts':
      return 'ts';
    case '.tsx':
      return 'tsx';
    case '.py':
      return 'py';
    case '.c':
    case '.h':
    case '.cpp':
    case '.cc':
    case '.cxx':
    case '.hpp':
      return 'cpp';
    case '.json':
      return 'json';
    default:
      return null;
  }
}

async function importLanguage(key: LoaderKey): Promise<Extension> {
  switch (key) {
    case 'html': {
      const { html } = await import('@codemirror/lang-html');
      return html();
    }
    case 'css': {
      const { css } = await import('@codemirror/lang-css');
      return css();
    }
    case 'js': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript();
    }
    case 'jsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ jsx: true });
    }
    case 'ts': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ typescript: true });
    }
    case 'tsx': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ jsx: true, typescript: true });
    }
    case 'py': {
      const { python } = await import('@codemirror/lang-python');
      return python();
    }
    case 'cpp': {
      const { cpp } = await import('@codemirror/lang-cpp');
      return cpp();
    }
    case 'json':
      return jsonStreamLanguage;
  }
}

export async function loadLanguageExtension(filePath: string): Promise<Extension> {
  const key = getLoaderKey(filePath);
  if (!key) {
    return [];
  }

  let pending = extensionCache.get(key);
  if (!pending) {
    pending = importLanguage(key).catch(() => {
      extensionCache.delete(key);
      return [];
    });
    extensionCache.set(key, pending);
  }
  return pending;
}
