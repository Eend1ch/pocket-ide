import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { detectEditorLang, getFileExtension, loadLanguageExtension } from './languages';

describe('editor languages', () => {
  it('detects language identifiers from file paths and extensions', () => {
    expect(detectEditorLang('index.html')).toBe('html');
    expect(detectEditorLang('pages/about.HTM')).toBe('html');
    expect(detectEditorLang('styles/main.css')).toBe('css');
    expect(detectEditorLang('src/app.js')).toBe('javascript');
    expect(detectEditorLang('src/app.mjs')).toBe('javascript');
    expect(detectEditorLang('src/app.cjs')).toBe('javascript');
    expect(detectEditorLang('src/App.jsx')).toBe('javascript');
    expect(detectEditorLang('src/main.ts')).toBe('typescript');
    expect(detectEditorLang('src/View.tsx')).toBe('typescript');
    expect(detectEditorLang('src/main.py')).toBe('python');
    expect(detectEditorLang('src/main.c')).toBe('cpp');
    expect(detectEditorLang('include/vec.h')).toBe('cpp');
    expect(detectEditorLang('src/main.cpp')).toBe('cpp');
    expect(detectEditorLang('src/main.cc')).toBe('cpp');
    expect(detectEditorLang('src/main.cxx')).toBe('cpp');
    expect(detectEditorLang('include/vec.hpp')).toBe('cpp');
    expect(detectEditorLang('project.json')).toBe('text');
    expect(detectEditorLang('README.md')).toBe('text');
    expect(detectEditorLang('Makefile')).toBe('text');
    expect(detectEditorLang('.gitignore')).toBe('text');
  });

  it('normalizes file extensions cleanly', () => {
    expect(getFileExtension('src/Main.CPP?v=1')).toBe('.cpp');
    expect(getFileExtension('C:\\project\\test.TSX')).toBe('.tsx');
    expect(getFileExtension('no_extension')).toBe('');
  });

  it('lazy-loads CodeMirror extensions for all supported formats including json', async () => {
    const sampleFiles: Array<[string, string]> = [
      ['index.html', '<div>hello</div>'],
      ['style.css', 'body { color: #fff; }'],
      ['app.js', 'const x = 1;'],
      ['app.jsx', 'const x = <div />;'],
      ['main.ts', 'const x: number = 1;'],
      ['view.tsx', 'const el: unknown = <span />;'],
      ['main.py', 'def greet():\n    return "hi"'],
      ['main.cpp', 'int main() { return 0; }'],
      ['project.json', '{"name": "demo", "count": 3, "ok": true, "extra": null}'],
      ['notes.txt', 'plain text'],
    ];

    for (const [filePath, doc] of sampleFiles) {
      const ext = await loadLanguageExtension(filePath);
      const state = EditorState.create({ doc, extensions: [ext] });
      expect(state.doc.toString()).toBe(doc);
    }
  });
});
