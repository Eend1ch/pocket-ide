import { describe, expect, it } from 'vitest';

const svelteFiles = import.meta.glob<string>(
  ['../ui/**/*.svelte', '../App.svelte'],
  { query: '?raw', import: 'default', eager: true },
);

const editorThemeFiles = import.meta.glob<string>(
  '../ui/editor/theme.ts',
  { query: '?raw', import: 'default', eager: true },
);

function extractStyleContent(filePath: string, source: string): string {
  if (!filePath.endsWith('.svelte')) {
    return source;
  }
  return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1] ?? '')
    .join('\n');
}

describe('UI token hygiene', () => {
  it('enforces Quiet Studio token counts in tokens.css :root', async () => {
    const fsSpec = 'node:fs';
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync(file: URL, encoding: 'utf8'): string;
    };
    const tokensCss = fsMod.readFileSync(
      new URL('./tokens.css', import.meta.url),
      'utf8',
    );
    const rootMatch = tokensCss.match(/:root\s*\{([^}]*)\}/);
    expect(rootMatch, `tokens.css length=${tokensCss.length}`).not.toBeNull();
    const rootBlock = rootMatch![1] ?? '';

    const textTokens = [
      ...rootBlock.matchAll(
        /^\s*(--text-(?!primary|secondary|muted|disabled)[a-z0-9-]+)\s*:/gm,
      ),
    ].map((m) => m[1]);
    const weightTokens = [
      ...rootBlock.matchAll(/^\s*(--weight-[a-z0-9-]+)\s*:/gm),
    ].map((m) => m[1]);
    const radiusTokens = [
      ...rootBlock.matchAll(/^\s*(--radius-[a-z0-9-]+)\s*:/gm),
    ].map((m) => m[1]);

    expect(textTokens.length, `text tokens: ${textTokens.join(', ')}`).toBeLessThanOrEqual(6);
    expect(weightTokens.length, `weight tokens: ${weightTokens.join(', ')}`).toBeLessThanOrEqual(3);
    expect(radiusTokens.length, `radius tokens: ${radiusTokens.join(', ')}`).toBeLessThanOrEqual(4);
    expect(tokensCss).not.toContain('--radius-lg');
  });

  it('prevents hardcoded font sizes, radii, numeric weights, colors, backdrop-filter, and unguarded hover in UI styles', () => {
    const allSources: Record<string, string> = {
      ...svelteFiles,
      ...editorThemeFiles,
    };
    const entries = Object.entries(allSources);
    expect(entries.length).toBeGreaterThan(20);

    const violations: string[] = [];

    for (const [rel, source] of entries) {
      const css = extractStyleContent(rel, source);
      const lines = css.split('\n');

      let inHoverMedia = false;
      let braceDepth = 0;
      let hoverMediaDepth = -1;

      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx]!.trim();
        if (/^@media\s*\(hover:\s*hover\)/.test(line)) {
          inHoverMedia = true;
          hoverMediaDepth = braceDepth;
        }

        const fsMatch = line.match(/font-size\s*:\s*([^;]+);?/i);
        if (fsMatch && !/^(var\(--[^)]+\)|inherit|0)$/.test(fsMatch[1]!.trim())) {
          violations.push(`${rel}:${idx + 1} hardcoded font-size: ${line}`);
        }

        const brMatch = line.match(/border-radius\s*:\s*([^;]+);?/i);
        if (brMatch) {
          const parts = brMatch[1]!.trim().split(/\s+/);
          if (parts.some((p) => !/^(var\(--radius-[^)]+\)|0|50%|9999px)$/.test(p))) {
            violations.push(`${rel}:${idx + 1} hardcoded border-radius: ${line}`);
          }
        }

        const fwMatch = line.match(/font-weight\s*:\s*([^;]+);?/i);
        if (fwMatch && /^\d/.test(fwMatch[1]!.trim())) {
          violations.push(`${rel}:${idx + 1} numeric font-weight: ${line}`);
        }

        if (/#[0-9a-fA-F]{3,8}\b/.test(line) || /\brgba?\(/.test(line)) {
          violations.push(`${rel}:${idx + 1} raw color literal: ${line}`);
        }

        if (/backdrop-filter/i.test(line)) {
          violations.push(`${rel}:${idx + 1} backdrop-filter: ${line}`);
        }

        if (/:hover\b/.test(line) && !inHoverMedia) {
          violations.push(`${rel}:${idx + 1} unguarded :hover: ${line}`);
        }

        for (const ch of line) {
          if (ch === '{') {
            braceDepth += 1;
          } else if (ch === '}') {
            braceDepth -= 1;
            if (inHoverMedia && braceDepth <= hoverMediaDepth) {
              inHoverMedia = false;
              hoverMediaDepth = -1;
            }
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
