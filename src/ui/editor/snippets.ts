import { snippet } from '@codemirror/autocomplete';
import type { EditorState, Transaction } from '@codemirror/state';

export type SnippetKind = 'for' | 'if' | 'while' | 'function' | 'class' | 'print';

export const SNIPPET_KINDS: readonly SnippetKind[] = [
  'for',
  'if',
  'while',
  'function',
  'class',
  'print',
] as const;

type SnippetLangKey =
  | 'python'
  | 'cpp'
  | 'typescript'
  | 'javascript'
  | 'html'
  | 'css'
  | 'fallback';

const TEMPLATES: Record<SnippetLangKey, Record<SnippetKind, string>> = {
  python: {
    for: 'for ${1:i} in range(${2:n}):\n\t${0}',
    if: 'if ${1:condition}:\n\t${0}',
    while: 'while ${1:condition}:\n\t${0}',
    function: 'def ${1:name}(${2:args}):\n\t${0}',
    class: 'class ${1:ClassName}:\n\tdef __init__(self${2}):\n\t\t${0}',
    print: 'print(${1:value})${0}',
  },
  cpp: {
    for: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${0}\n}',
    if: 'if (${1:condition}) {\n\t${0}\n}',
    while: 'while (${1:condition}) {\n\t${0}\n}',
    function: '${1:void} ${2:name}(${3}) {\n\t${0}\n}',
    class: 'class ${1:ClassName} {\npublic:\n\t${1:ClassName}() {}\n\t${0}\n};',
    print: 'std::cout << ${1:value} << "\\n";${0}',
  },
  typescript: {
    for: 'for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${0}\n}',
    if: 'if (${1:condition}) {\n\t${0}\n}',
    while: 'while (${1:condition}) {\n\t${0}\n}',
    function: 'function ${1:name}(${2:arg}: ${3:unknown}): ${4:void} {\n\t${0}\n}',
    class: 'class ${1:ClassName} {\n\tconstructor(${2}) {\n\t\t${0}\n\t}\n}',
    print: 'console.log(${1:value});${0}',
  },
  javascript: {
    for: 'for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${0}\n}',
    if: 'if (${1:condition}) {\n\t${0}\n}',
    while: 'while (${1:condition}) {\n\t${0}\n}',
    function: 'function ${1:name}(${2:args}) {\n\t${0}\n}',
    class: 'class ${1:ClassName} {\n\tconstructor(${2}) {\n\t\t${0}\n\t}\n}',
    print: 'console.log(${1:value});${0}',
  },
  html: {
    for: '<${1:ul}>\n\t<li>${2:item}</li>\n\t${0}\n</${1:ul}>',
    if: '<template id="${1:condition}">\n\t${0}\n</template>',
    while: '<section id="${1:section}">\n\t${0}\n</section>',
    function: '<script>\n\tfunction ${1:name}(${2}) {\n\t\t${0}\n\t}\n</script>',
    class: '<${1:div} class="${2:card}">\n\t${0}\n</${1:div}>',
    print: '<p>${1:text}</p>${0}',
  },
  css: {
    for: '@media (${1:max-width: 768px}) {\n\t${2:.container} {\n\t\t${0}\n\t}\n}',
    if: '@supports (${1:display: grid}) {\n\t${2:.grid} {\n\t\t${0}\n\t}\n}',
    while: '@keyframes ${1:fadeIn} {\n\tfrom {\n\t\t${2:opacity: 0;}\n\t}\n\tto {\n\t\t${0}\n\t}\n}',
    function: ':root {\n\t--${1:token}: ${2:value};\n\t${0}\n}',
    class: '.${1:className} {\n\t${2:display}: ${0:block};\n}',
    print: '/* ${1:note} */${0}',
  },
  fallback: {
    for: 'for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${0}\n}',
    if: 'if (${1:condition}) {\n\t${0}\n}',
    while: 'while (${1:condition}) {\n\t${0}\n}',
    function: 'function ${1:name}(${2:args}) {\n\t${0}\n}',
    class: 'class ${1:ClassName} {\n\t${0}\n}',
    print: 'print(${1:value})${0}',
  },
};

function normalizeSnippetLang(lang: string): SnippetLangKey {
  switch (lang.trim().toLowerCase()) {
    case 'python':
    case 'py':
      return 'python';
    case 'cpp':
    case 'c++':
    case 'c':
    case 'h':
    case 'hpp':
    case 'cc':
    case 'cxx':
      return 'cpp';
    case 'typescript':
    case 'ts':
    case 'tsx':
      return 'typescript';
    case 'javascript':
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'web':
    case 'html':
    case 'htm':
      return 'html';
    case 'css':
      return 'css';
    default:
      return 'fallback';
  }
}

export function getSnippetTemplate(lang: string, kind: SnippetKind): string {
  const key = normalizeSnippetLang(lang);
  return TEMPLATES[key][kind];
}

export function getSnippetPreview(lang: string, kind: SnippetKind): string {
  const template = getSnippetTemplate(lang, kind);
  const firstLine = template.split('\n')[0] ?? template;
  return firstLine
    .replace(/\$\{\d+:([^}]*)\}/g, '$1')
    .replace(/\$\{\d*\}/g, '')
    .trim();
}

export interface SnippetTarget {
  state: EditorState;
  dispatch: (tr: Transaction) => void;
}

export function applySnippet(
  view: SnippetTarget,
  lang: string,
  kind: SnippetKind,
): void {
  const template = getSnippetTemplate(lang, kind);
  const { from, to } = view.state.selection.main;
  snippet(template)(view, null, from, to);
}
