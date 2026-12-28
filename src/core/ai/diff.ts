export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

const PROPOSED_EDIT_RE = /```proposed-edit[^\n]*\r?\n([\s\S]*?)```/i;
const ANY_FENCED_CODE_RE = /```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/;

export function extractProposedCode(responseText: string): string | null {
  const explicitMatch = responseText.match(PROPOSED_EDIT_RE);
  if (explicitMatch && typeof explicitMatch[1] === 'string') {
    return explicitMatch[1].replace(/\r\n/g, '\n').replace(/\n$/, '');
  }
  const fallbackMatch = responseText.match(ANY_FENCED_CODE_RE);
  if (fallbackMatch && typeof fallbackMatch[1] === 'string') {
    return fallbackMatch[1].replace(/\r\n/g, '\n').replace(/\n$/, '');
  }
  return null;
}

export type ProposedEditConflictReason = 'none' | 'file_changed' | 'range_changed';

export interface CheckProposedEditConflictInput {
  currentContent: string;
  mode: 'file' | 'selection';
  selectionRange?: { from: number; to: number };
  expectedContent: string;
  expectedFullContent: string;
}

export function checkProposedEditConflict(
  input: CheckProposedEditConflictInput,
): ProposedEditConflictReason {
  if (input.mode === 'selection') {
    const range = input.selectionRange;
    if (!range || range.from < 0 || range.to < range.from) {
      return 'range_changed';
    }
    if (range.to > input.currentContent.length) {
      return 'range_changed';
    }
    const slice = input.currentContent.slice(range.from, range.to);
    if (slice !== input.expectedContent) {
      return 'range_changed';
    }
    return 'none';
  }

  return input.currentContent === input.expectedFullContent ? 'none' : 'file_changed';
}

export function applyProposedEdit(
  originalFileContent: string,
  proposedCode: string,
  selectionRange?: { from: number; to: number },
): string {
  if (
    selectionRange &&
    selectionRange.from >= 0 &&
    selectionRange.to >= selectionRange.from &&
    selectionRange.to <= originalFileContent.length
  ) {
    return (
      originalFileContent.slice(0, selectionRange.from) +
      proposedCode +
      originalFileContent.slice(selectionRange.to)
    );
  }
  return proposedCode;
}

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const m = a.length;
  const n = b.length;

  // Guard against degenerate giant files with fast fallback
  if (m * n > 250_000) {
    const out: DiffLine[] = [];
    a.forEach((line, idx) => out.push({ type: 'remove', text: line, oldLine: idx + 1 }));
    b.forEach((line, idx) => out.push({ type: 'add', text: line, newLine: idx + 1 }));
    return out;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = down >= right ? down : right;
      }
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: 'context', text: a[i]!, oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      result.push({ type: 'remove', text: a[i]!, oldLine: i + 1 });
      i++;
    } else {
      result.push({ type: 'add', text: b[j]!, newLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: 'remove', text: a[i]!, oldLine: i + 1 });
    i++;
  }
  while (j < n) {
    result.push({ type: 'add', text: b[j]!, newLine: j + 1 });
    j++;
  }

  return result;
}
