import { describe, expect, it } from 'vitest';
import { createLayoutAutoSwitcher, detectSyntaxZone } from './lang-context';

describe('detectSyntaxZone', () => {
  it('detects Python comments, strings, triple-quoted strings, and code', () => {
    const py = 'x = 1 # привет\ns = "hello"\nt = """multi\nline"""\ny = 2';
    expect(detectSyntaxZone(py, 2, 'python')).toBe('code');
    expect(detectSyntaxZone(py, py.indexOf('привет') + 2, 'python')).toBe('comment');
    expect(detectSyntaxZone(py, py.indexOf('hello') + 1, 'python')).toBe('string');
    expect(detectSyntaxZone(py, py.indexOf('line') + 1, 'python')).toBe('string');
    expect(detectSyntaxZone(py, py.indexOf('y = 2') + 1, 'python')).toBe('code');
    expect(detectSyntaxZone(py, py.indexOf('s =') + 1, 'python')).toBe('code');
    expect(detectSyntaxZone(py, py.indexOf('"hello"') + 7, 'python')).toBe('code');
  });

  it('handles C/JS comments, escaped quotes, HTML comments, and CSS comments', () => {
    const js = 'const s = "a\\"b"; // note\n/* block */\nlet x = 1;';
    expect(detectSyntaxZone(js, js.indexOf('b'), 'javascript')).toBe('string');
    expect(detectSyntaxZone(js, js.indexOf('note') + 1, 'javascript')).toBe('comment');
    expect(detectSyntaxZone(js, js.indexOf('block') + 2, 'javascript')).toBe('comment');
    expect(detectSyntaxZone(js, js.indexOf('let x') + 2, 'javascript')).toBe('code');

    const html = '<!-- коммент --><div class="box"></div>';
    expect(detectSyntaxZone(html, 6, 'html')).toBe('comment');
    expect(detectSyntaxZone(html, html.indexOf('box') + 1, 'html')).toBe('string');
    expect(detectSyntaxZone(html, html.indexOf('div'), 'html')).toBe('code');

    const css = '/* стиль */ body { color: "red"; }';
    expect(detectSyntaxZone(css, 4, 'css')).toBe('comment');
    expect(detectSyntaxZone(css, css.indexOf('red') + 1, 'css')).toBe('string');
    expect(detectSyntaxZone(css, css.indexOf('color'), 'css')).toBe('code');
  });
});

describe('createLayoutAutoSwitcher', () => {
  it('switches EN in code, textLang in comments, remembers string layout, and respects manual override', () => {
    const sw = createLayoutAutoSwitcher('ru');
    expect(sw.getLayout()).toBe('en');

    expect(sw.onZoneChange('comment', 'ru', true)).toBe('ru');
    // Manual override stays inside the same zone
    expect(sw.onManualToggle('ru')).toBe('en');
    expect(sw.onZoneChange('comment', 'ru', true)).toBe('en');

    // Leaving comment resets override
    expect(sw.onZoneChange('code', 'ru', true)).toBe('en');
    expect(sw.onZoneChange('comment', 'uk', true)).toBe('uk');

    // Strings remember last layout used in strings
    expect(sw.onZoneChange('string', 'ru', true)).toBe('ru');
    expect(sw.onManualToggle('ru')).toBe('en');
    expect(sw.onZoneChange('code', 'ru', true)).toBe('en');
    expect(sw.onZoneChange('string', 'ru', true)).toBe('en');
  });

  it('keeps layout unchanged when autoSwitchEnabled is false', () => {
    const sw = createLayoutAutoSwitcher('uk');
    expect(sw.onZoneChange('comment', 'uk', false)).toBe('en');
    expect(sw.onManualToggle('uk')).toBe('uk');
    expect(sw.onZoneChange('code', 'uk', false)).toBe('uk');
  });
});
