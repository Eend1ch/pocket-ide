<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '../../core/i18n';
  import {
    applyProposedEdit,
    computeLineDiff,
    extractProposedCode,
    type DiffLine,
  } from '../../core/ai/diff';
  import {
    buildAiSystemPrompt,
    formatPromptWithAttachment,
    prepareSafeAttachment,
  } from '../../core/ai/prompt-safety';
  import { createAiProvider } from '../../core/ai/providers';
  import {
    AiProviderError,
    getDefaultAiModel,
    type AiChatMessage,
    type AiContextAttachment,
    type AiProviderId,
    type AiTokenUsage,
  } from '../../core/ai/types';
  import {
    getDefaultSecretVault,
    redactSecrets,
    SecretVaultError,
    type SecretStatus,
  } from '../../core/security/key-vault';
  import type { AppSettings } from '../../core/meta/types';

  interface Props {
    settings: AppSettings;
    active?: boolean;
    filePath: string | null;
    lang: string;
    fileContent: string;
    selection: { from: number; to: number; text: string } | null;
    onApplyCode: (nextFileContent: string) => void | Promise<void>;
    onOpenSettings: () => void;
  }

  let {
    settings,
    active = true,
    filePath,
    lang,
    fileContent,
    selection,
    onApplyCode,
    onOpenSettings,
  }: Props = $props();

  interface UiChatEntry {
    id: number;
    role: 'user' | 'assistant';
    text: string;
    proposedCode?: string | null;
    diffLines?: DiffLine[];
    applied?: boolean;
  }

  const vault = getDefaultSecretVault();
  const slot = $derived(`ai-${settings.aiProvider ?? 'anthropic'}`);

  let keyStatus = $state<SecretStatus>({ present: false, mode: null, unlocked: false });
  let unlockPassInput = $state('');
  let unlockError = $state<string | null>(null);

  let promptInput = $state('');
  let includeContext = $state(true);
  let inspectContextOpen = $state(false);
  let streaming = $state(false);
  let entries = $state<UiChatEntry[]>([]);
  let lastUsage = $state<AiTokenUsage | null>(null);
  let errorMessage = $state<string | null>(null);
  let appliedNotice = $state(false);
  let nextId = 1;
  let abortController: AbortController | null = null;

  const attachment = $derived<AiContextAttachment | null>(
    active && filePath
      ? prepareSafeAttachment({
          path: filePath,
          lang,
          fileContent,
          selection,
        })
      : null,
  );

  async function refreshKeyStatus(): Promise<void> {
    keyStatus = await vault.getStatus(slot);
  }

  $effect(() => {
    const activeSlot = slot;
    const isActive = active;
    if (isActive) {
      void refreshKeyStatus();
    }
    return vault.onChange((changedSlot) => {
      if (isActive && (changedSlot === activeSlot || changedSlot === '*')) {
        void refreshKeyStatus();
      }
    });
  });

  onDestroy(() => {
    abortController?.abort();
  });

  async function handleUnlock(): Promise<void> {
    if (!unlockPassInput.trim()) return;
    unlockError = null;
    try {
      await vault.unlockSecret(slot, unlockPassInput);
      unlockPassInput = '';
      await refreshKeyStatus();
    } catch (err) {
      if (err instanceof SecretVaultError && err.code === 'invalid_passphrase') {
        unlockError = $t('ai.wrongPassphrase');
      } else {
        unlockError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  function mapProviderErrorMessage(err: unknown): string {
    if (err instanceof AiProviderError) {
      if (err.code === 'invalid_key') return $t('ai.errorInvalidKey');
      if (err.code === 'rate_limit') return $t('ai.errorRateLimit');
      if (err.code === 'offline') return $t('ai.errorOffline');
      return $t('ai.errorGeneric', { message: err.message });
    }
    return $t('ai.errorGeneric', {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  function buildQuickPrompt(kind: 'explain' | 'fix' | 'tests'): string {
    const scope = attachment?.mode === 'selection' ? 'this selected code' : 'this open file';
    if (kind === 'explain') return `Explain clearly what ${scope} does step by step.`;
    if (kind === 'fix')
      return `Find any bugs or issues in ${scope} and return the corrected code inside a \`\`\`proposed-edit block.`;
    return `Write concise unit tests for ${scope}. Place runnable test code inside a \`\`\`proposed-edit block.`;
  }

  async function sendPrompt(overridePrompt?: string): Promise<void> {
    if (streaming) return;
    const rawPrompt = (overridePrompt ?? promptInput).trim();
    if (!rawPrompt) return;

    await refreshKeyStatus();
    if (!keyStatus.present || !keyStatus.unlocked) {
      return;
    }

    const activeProviderId: AiProviderId = settings.aiProvider ?? 'anthropic';
    const model = settings.aiModel || getDefaultAiModel(activeProviderId);
    const activeAttachment = includeContext ? attachment : null;
    const formattedPrompt = formatPromptWithAttachment(rawPrompt, activeAttachment);

    let apiKey = '';
    try {
      apiKey = await vault.getSecret(slot);
    } catch (err) {
      if (err instanceof SecretVaultError && err.code === 'locked') {
        await refreshKeyStatus();
        return;
      }
      errorMessage = mapProviderErrorMessage(err);
      return;
    }

    errorMessage = null;
    appliedNotice = false;
    if (!overridePrompt) {
      promptInput = '';
    }

    const priorHistory: AiChatMessage[] = entries.map((e) => ({
      role: e.role,
      content: e.text,
    }));

    const userEntryId = nextId++;
    const assistantEntryId = nextId++;
    const capturedAttachment = activeAttachment;

    entries = [
      ...entries,
      { id: userEntryId, role: 'user', text: rawPrompt },
      { id: assistantEntryId, role: 'assistant', text: '' },
    ];

    streaming = true;
    abortController = new AbortController();
    const provider = createAiProvider(activeProviderId);
    let accumulated = '';

    try {
      for await (const ev of provider.streamChat({
        apiKey,
        model,
        systemPrompt: buildAiSystemPrompt(),
        messages: [...priorHistory, { role: 'user', content: formattedPrompt }],
        signal: abortController.signal,
      })) {
        if (ev.type === 'delta') {
          accumulated += redactSecrets(ev.text, [apiKey]);
          entries = entries.map((item) =>
            item.id === assistantEntryId ? { ...item, text: accumulated } : item,
          );
        } else if (ev.type === 'usage') {
          lastUsage = ev.usage;
        }
      }

      const proposedCode = extractProposedCode(accumulated);
      if (proposedCode !== null) {
        const beforeText = capturedAttachment?.content ?? fileContent;
        const diffLines = computeLineDiff(beforeText, proposedCode);
        entries = entries.map((item) =>
          item.id === assistantEntryId
            ? {
                ...item,
                proposedCode,
                diffLines,
              }
            : item,
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        errorMessage = redactSecrets(mapProviderErrorMessage(err), [apiKey]);
      }
    } finally {
      streaming = false;
      abortController = null;
      apiKey = '';
    }
  }

  function handleStop(): void {
    abortController?.abort();
  }

  async function handleApplyDiff(entry: UiChatEntry): Promise<void> {
    if (!entry.proposedCode) return;
    const range = attachment?.mode === 'selection' ? attachment.selectionRange : undefined;
    const nextDoc = applyProposedEdit(fileContent, entry.proposedCode, range);
    await onApplyCode(nextDoc);
    entries = entries.map((item) =>
      item.id === entry.id ? { ...item, applied: true } : item,
    );
    appliedNotice = true;
  }

  function handleDiscardDiff(entryId: number): void {
    entries = entries.map((item) =>
      item.id === entryId ? { ...item, proposedCode: null, diffLines: undefined } : item,
    );
  }
</script>

<section class="ai-panel" data-testid="ai-panel">
  {#if !keyStatus.present}
    <div class="empty-card" data-testid="ai-needs-key-state">
      <h3 class="empty-title">{$t('ai.emptyNeedKeyTitle')}</h3>
      <p class="empty-desc">{$t('ai.emptyNeedKeyDesc')}</p>
      <button
        type="button"
        class="primary-btn"
        data-testid="ai-open-settings-btn"
        onclick={onOpenSettings}
      >
        {$t('ai.openSettingsBtn')}
      </button>
    </div>
  {:else if !keyStatus.unlocked}
    <div class="empty-card" data-testid="ai-locked-state">
      <p class="empty-desc">{$t('ai.unlockPrompt')}</p>
      <div class="unlock-row">
        <input
          type="password"
          class="text-input"
          bind:value={unlockPassInput}
          placeholder={$t('ai.passphrasePlaceholder')}
          autocomplete="off"
          data-testid="ai-panel-unlock-input"
        />
        <button
          type="button"
          class="primary-btn"
          data-testid="ai-panel-unlock-btn"
          onclick={handleUnlock}
        >
          {$t('ai.unlockKeyBtn')}
        </button>
      </div>
      {#if unlockError}
        <p class="err-banner" role="alert">{unlockError}</p>
      {/if}
    </div>
  {:else}
    <div class="quick-actions">
      <button
        type="button"
        class="quick-btn"
        disabled={streaming || !filePath}
        data-testid="ai-action-explain"
        onclick={() => void sendPrompt(buildQuickPrompt('explain'))}
      >
        {$t('ai.quickExplain')}
      </button>
      <button
        type="button"
        class="quick-btn"
        disabled={streaming || !filePath}
        data-testid="ai-action-fix"
        onclick={() => void sendPrompt(buildQuickPrompt('fix'))}
      >
        {$t('ai.quickFix')}
      </button>
      <button
        type="button"
        class="quick-btn"
        disabled={streaming || !filePath}
        data-testid="ai-action-tests"
        onclick={() => void sendPrompt(buildQuickPrompt('tests'))}
      >
        {$t('ai.quickTests')}
      </button>
    </div>

    {#if attachment}
      <div class="context-card" data-testid="ai-context-preview">
        <div class="context-top">
          <label class="context-toggle">
            <input
              type="checkbox"
              bind:checked={includeContext}
              data-testid="ai-include-context-checkbox"
            />
            <span class="context-summary">
              {attachment.mode === 'selection'
                ? $t('ai.contextSelection', {
                    path: attachment.path,
                    lines: attachment.lineCount,
                    chars: attachment.charCount,
                  })
                : $t('ai.contextFile', {
                    path: attachment.path,
                    lines: attachment.lineCount,
                    chars: attachment.charCount,
                  })}
            </span>
          </label>
          <button
            type="button"
            class="inspect-btn"
            data-testid="ai-inspect-context-btn"
            onclick={() => {
              inspectContextOpen = !inspectContextOpen;
            }}
          >
            {$t('ai.inspectContextBtn')}
          </button>
        </div>

        {#if inspectContextOpen}
          <pre class="context-body mono" data-testid="ai-context-content">{attachment.content}</pre>
        {/if}
      </div>
    {/if}

    {#if errorMessage}
      <div class="err-banner" role="alert" data-testid="ai-error-banner">{errorMessage}</div>
    {/if}

    {#if appliedNotice}
      <div class="ok-banner" role="status" data-testid="ai-applied-banner">
        {$t('ai.appliedNotice')}
      </div>
    {/if}

    <div class="chat-scroll" data-testid="ai-chat-messages">
      {#each entries as entry (entry.id)}
        <div class="chat-msg is-{entry.role}" data-testid={`ai-msg-${entry.role}`}>
          <div class="msg-text">{entry.text || (streaming ? $t('ai.streamingStatus') : '')}</div>

          {#if entry.diffLines && entry.proposedCode}
            <div class="diff-box" data-testid="ai-diff-preview">
              <div class="diff-header">{$t('ai.diffTitle')}</div>
              <pre class="diff-lines mono">{#each entry.diffLines as line, idx (idx)}<span
                    class="diff-line is-{line.type}"
                  >{line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}{line.text}</span>
{/each}</pre>
              <div class="diff-actions">
                {#if !entry.applied}
                  <button
                    type="button"
                    class="primary-btn"
                    data-testid="ai-apply-diff-btn"
                    onclick={() => void handleApplyDiff(entry)}
                  >
                    {$t('ai.applyDiffBtn')}
                  </button>
                  <button
                    type="button"
                    class="secondary-btn"
                    data-testid="ai-discard-diff-btn"
                    onclick={() => handleDiscardDiff(entry.id)}
                  >
                    {$t('ai.discardDiffBtn')}
                  </button>
                {/if}
                <span class="no-autorun-note">{$t('ai.noAutoRunNote')}</span>
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>

    {#if lastUsage}
      <div class="usage-bar mono" data-testid="ai-usage-badge">
        {$t('ai.usageLabel', {
          input: lastUsage.inputTokens,
          output: lastUsage.outputTokens,
          total: lastUsage.totalTokens,
        })}
      </div>
    {/if}

    <form
      class="composer"
      onsubmit={(e) => {
        e.preventDefault();
        void sendPrompt();
      }}
    >
      <textarea
        class="prompt-input"
        rows="2"
        bind:value={promptInput}
        placeholder={$t('ai.promptPlaceholder')}
        disabled={streaming}
        data-testid="ai-prompt-input"
      ></textarea>
      {#if streaming}
        <button
          type="button"
          class="stop-btn"
          data-testid="ai-stop-btn"
          onclick={handleStop}
        >
          {$t('ai.stopBtn')}
        </button>
      {:else}
        <button
          type="submit"
          class="primary-btn"
          disabled={!promptInput.trim()}
          data-testid="ai-send-btn"
        >
          {$t('ai.sendBtn')}
        </button>
      {/if}
    </form>
  {/if}
</section>

<style>
  .ai-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    padding: var(--space-3);
    overflow: hidden;
    background-color: var(--bg-primary);
    color: var(--text-primary);
  }

  .empty-card {
    margin: auto 0;
    padding: var(--space-4);
    border-radius: var(--radius-lg);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
  }

  .empty-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 650;
  }

  .empty-desc {
    margin: 0;
    font-size: 0.875rem;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .unlock-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    width: 100%;
  }

  .quick-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }

  .quick-btn,
  .inspect-btn,
  .secondary-btn {
    min-height: var(--touch-target);
    padding: 0 12px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    border: 1px solid var(--border-hairline);
    color: var(--text-primary);
    font-size: 0.8125rem;
    font-weight: 600;
  }

  .context-card {
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex-shrink: 0;
  }

  .context-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .context-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--touch-target);
    min-width: 0;
    font-size: 0.8125rem;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .context-toggle input[type='checkbox'] {
    width: 18px;
    height: 18px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .context-summary {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .context-body {
    margin: 0;
    max-height: 130px;
    overflow: auto;
    padding: 8px;
    border-radius: var(--radius-sm);
    background-color: var(--bg-surface-secondary);
    font-size: 0.78rem;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .chat-msg {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    font-size: 0.875rem;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-msg.is-user {
    background-color: var(--accent-soft);
    color: var(--text-primary);
    align-self: flex-end;
    max-width: 92%;
  }

  .chat-msg.is-assistant {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-hairline);
  }

  .diff-box {
    margin-top: 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .diff-header {
    padding: 6px 10px;
    font-size: 0.78rem;
    font-weight: 650;
    color: var(--text-secondary);
    background-color: var(--bg-surface-secondary);
    border-bottom: 1px solid var(--border-hairline);
  }

  .diff-lines {
    margin: 0;
    padding: 8px;
    font-size: 0.78rem;
    overflow-x: auto;
  }

  .diff-line {
    display: block;
    padding: 1px 4px;
  }

  .diff-line.is-add {
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
  }

  .diff-line.is-remove {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .diff-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-top: 1px solid var(--border-hairline);
  }

  .no-autorun-note {
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  .usage-bar {
    font-size: 0.75rem;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .composer {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    flex-shrink: 0;
  }

  .prompt-input,
  .text-input {
    flex: 1 1 auto;
    min-height: var(--touch-target);
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 16px;
    resize: none;
  }

  .primary-btn,
  .stop-btn {
    min-height: var(--touch-target);
    padding: 0 14px;
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    font-weight: 650;
    flex-shrink: 0;
  }

  .primary-btn {
    background-color: var(--accent);
    color: var(--accent-fg);
  }

  .stop-btn {
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
  }

  .err-banner {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: 0.8125rem;
    flex-shrink: 0;
  }

  .ok-banner {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    font-size: 0.8125rem;
    flex-shrink: 0;
  }
</style>
