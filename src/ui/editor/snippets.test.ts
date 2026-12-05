import { hasNextSnippetField, nextSnippetField } from '@codemirror/autocomplete';
import { indentUnit } from '@codemirror/language';
import { EditorState, type Transaction } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  SNIPPET_KINDS,
  applySnippet,
  getSnippetPreview,
  getSnippetTemplate,
  type SnippetKind,
} from './snippets';

function createMockView(doc = '', pos = 0, indent = '  ') {
  let state = EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: [EditorState.allowMultipleSelections.of(true), indentUnit.of(indent)],
  });

  const view = {
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = tr.state;
    },
  };

  return view;
}

describe('editor snippets', () => {
  const coreLangs = ['python', 'cpp', 'typescript', 'javascript'] as const;

  it('provides all 6 snippet kinds for python, cpp, typescript, and javascript', () => {
    expect(SNIPPET_KINDS).toEqual(['for', 'if', 'while', 'function', 'class', 'print']);

    for (const lang of coreLangs) {
      for (const kind of SNIPPET_KINDS) {
        const template = getSnippetTemplate(lang, kind);
        expect(template.trim().length, `${lang}.${kind} should be non-empty`).toBeGreaterThan(0);
        expect(template, `${lang}.${kind} should contain placeholders`).toMatch(/\$\{\d+/);
      }
    }
  });

  it('produces idiomatic python snippets and applies them with active tabstops', () => {
    expect(getSnippetTemplate('python', 'for')).toContain('for ');
    expect(getSnippetTemplate('python', 'for')).toContain('in range(');
    expect(getSnippetTemplate('python', 'if')).toContain('if ');
    expect(getSnippetTemplate('python', 'while')).toContain('while ');
    expect(getSnippetTemplate('python', 'function')).toContain('def ');
    expect(getSnippetTemplate('python', 'class')).toContain('class ');
    expect(getSnippetTemplate('python', 'print')).toContain('print(');

    for (const kind of SNIPPET_KINDS) {
      const view = createMockView('', 0, '    ');
      applySnippet(view, 'python', kind);
      expect(view.state.doc.toString().length).toBeGreaterThan(0);
      expect(hasNextSnippetField(view.state), `python.${kind} should have next tabstop`).toBe(true);
    }

    const forView = createMockView('', 0, '    ');
    applySnippet(forView, 'python', 'for');
    expect(forView.state.doc.toString()).toBe('for i in range(n):\n    ');
    const firstRange = forView.state.selection.main;
    expect(forView.state.sliceDoc(firstRange.from, firstRange.to)).toBe('i');

    expect(nextSnippetField(forView)).toBe(true);
    const secondRange = forView.state.selection.main;
    expect(forView.state.sliceDoc(secondRange.from, secondRange.to)).toBe('n');

    expect(nextSnippetField(forView)).toBe(true);
    expect(hasNextSnippetField(forView.state)).toBe(false);
  });

  it('produces idiomatic cpp snippets and links repeated loop index fields', () => {
    expect(getSnippetTemplate('cpp', 'for')).toContain('for (int ');
    expect(getSnippetTemplate('cpp', 'if')).toContain('if (');
    expect(getSnippetTemplate('cpp', 'while')).toContain('while (');
    expect(getSnippetTemplate('cpp', 'function')).toContain('void');
    expect(getSnippetTemplate('cpp', 'class')).toContain('public:');
    expect(getSnippetTemplate('cpp', 'print')).toContain('std::cout <<');

    for (const kind of SNIPPET_KINDS) {
      const view = createMockView();
      applySnippet(view, 'cpp', kind);
      expect(view.state.doc.toString().length).toBeGreaterThan(0);
      expect(hasNextSnippetField(view.state), `cpp.${kind} should have next tabstop`).toBe(true);
    }

    const forView = createMockView();
    applySnippet(forView, 'cpp', 'for');
    expect(forView.state.doc.toString()).toBe('for (int i = 0; i < n; i++) {\n  \n}');
    expect(forView.state.selection.ranges.length).toBe(3);

    forView.dispatch(forView.state.update(forView.state.replaceSelection('idx')));
    expect(forView.state.doc.toString()).toBe('for (int idx = 0; idx < n; idx++) {\n  \n}');
  });

  it('produces idiomatic typescript and javascript snippets', () => {
    expect(getSnippetTemplate('typescript', 'function')).toContain(': ');
    expect(getSnippetTemplate('typescript', 'class')).toContain('constructor(');
    expect(getSnippetTemplate('typescript', 'print')).toContain('console.log(');

    expect(getSnippetTemplate('javascript', 'for')).toContain('for (let ');
    expect(getSnippetTemplate('javascript', 'function')).toContain('function ');
    expect(getSnippetTemplate('javascript', 'class')).toContain('constructor(');
    expect(getSnippetTemplate('javascript', 'print')).toContain('console.log(');

    for (const lang of ['typescript', 'javascript'] as const) {
      for (const kind of SNIPPET_KINDS) {
        const view = createMockView();
        applySnippet(view, lang, kind);
        expect(view.state.doc.toString().length).toBeGreaterThan(0);
        expect(hasNextSnippetField(view.state), `${lang}.${kind} should have next tabstop`).toBe(
          true,
        );
      }
    }
  });

  it('supports html/web, css, aliases, and fallback languages cleanly', () => {
    const cases: Array<[string, SnippetKind]> = [
      ['web', 'class'],
      ['html', 'function'],
      ['css', 'class'],
      ['ts', 'for'],
      ['js', 'if'],
      ['c++', 'print'],
      ['unknown-lang', 'while'],
    ];

    for (const [lang, kind] of cases) {
      const view = createMockView();
      applySnippet(view, lang, kind);
      expect(view.state.doc.toString().length).toBeGreaterThan(0);
      expect(getSnippetPreview(lang, kind).length).toBeGreaterThan(0);
    }
  });

  it('preserves line indentation when inserting multiline snippets inside nested blocks', () => {
    const view = createMockView('def main():\n    ', 16, '    ');
    applySnippet(view, 'python', 'if');
    expect(view.state.doc.toString()).toBe('def main():\n    if condition:\n        ');
  });
});
