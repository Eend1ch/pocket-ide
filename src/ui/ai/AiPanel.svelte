<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t } from '../../core/i18n';
  import {
    computeLineDiff,
    extractProposedCode,
    type DiffLine,
    type ProposedEditConflictReason,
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
  import {
    startVoiceDictation,
    type VoiceDictationHandle,
  } from '../../core/voice/speech';
  import type { AppSettings } from '../../core/meta/types';
  import Button from '../common/Button.svelte';
  import Checkbox from '../common/Checkbox.svelte';
  import ConfirmDialog from '../common/ConfirmDialog.svelte';
  import Icon from '../common/Icon.svelte';

  export interface AiApplyRequest {
    targetFilePath: string;
    mode: 'file' | 'selection';
    selectionRange?: { from: number; to: number };
    expectedContent: string;
    expectedFullContent: string;
    proposedCode: string;
    force?: boolean;
  }

  export type AiApplyResult =
    | { status: 'applied' }
    | { status: 'conflict'; reason: ProposedEditConflictReason | 'file_missing' };

  interface Props {
    settings: AppSettings;
    active?: boolean;
    filePath: string | null;
    lang: string;
    fileContent: string;
    selection: { from: number; to: number; text: string } | null;
    onApplyCode: (request: AiApplyRequest) => AiApplyResult | Promise<AiApplyResult>;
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

  interface CapturedEditTarget {
    targetFilePath: string;
    mode: 'file' | 'selection';
    selectionRange?: { from: number; to: number };
    expectedContent: string;
    expectedFullContent: string;
  }

  interface UiChatEntry {
    id: number;
    role: 'user' | 'assistant';
    text: string;
    proposedCode?: string | null;
    diffLines?: DiffLine[];
    applied?: boolean;
    editTarget?: CapturedEditTarget;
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
  let pendingConflict = $state<{
    entryId: number;
    request: AiApplyRequest;
    reason: ProposedEditConflictReason | 'file_missing';
  } | null>(null);
  let nextId = 1;
  let abortController: AbortController | null = null;
  let promptEl = $state<HTMLTextAreaElement | null>(null);
  let voiceListening = $state(false);
  let voiceHint = $state<string | null>(null);
  let voiceHandle: VoiceDictationHandle | null = null;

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

  function stopVoice(): void {
    if (voiceHandle) {
      const h = voiceHandle;
      voiceHandle = null;
      h.stop();
    }
    voiceListening = false;
  }

  function handleMicClick(): void {
    voiceHint = null;
    if (voiceListening) {
      stopVoice();
      return;
    }
    voiceHandle = startVoiceDictation({
      lang: settings.locale ?? 'en',
      silenceTimeoutMs: 3000,
      onText(text) {
        promptInput = promptInput.trim() ? `${promptInput.trim()} ${text}` : text;
      },
      onListeningChange(listening) {
        voiceListening = listening;
        if (!listening) voiceHandle = null;
      },
      onFallback() {
        voiceHandle = null;
        voiceListening = false;
        voiceHint = $t('voice.fallbackHint');
        promptEl?.focus();
      },
    });
  }

  async function refreshKeyStatus(): Promise<void> {
    keyStatus = await vault.getStatus(slot);
  }

  $effect(() => {
    const activeSlot = slot;
    const isActive = active;
    if (isActive) {
      void refreshKeyStatus();
    } else {
      stopVoice();
    }
    return vault.onChange((changedSlot) => {
      if (isActive && (changedSlot === activeSlot || changedSlot === '*')) {
        void refreshKeyStatus();
      }
    });
  });

  onDestroy(() => {
    abortController?.abort();
    stopVoice();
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
      if (err.code === 'quota_exceeded') return $t('ai.errorQuotaExceeded');
      if (err.code === 'cors_blocked') return $t('ai.errorCorsBlocked');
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
    const customBaseUrl =
      activeProviderId === 'custom' ? settings.aiCustomConfig?.baseUrl : undefined;
    const model =
      (activeProviderId === 'custom'
        ? settings.aiCustomConfig?.model || settings.aiModel
        : settings.aiModel) || getDefaultAiModel(activeProviderId);
    const activeAttachment = includeContext ? attachment : null;
    const formattedPrompt = formatPromptWithAttachment(rawPrompt, activeAttachment);

    const capturedTarget: CapturedEditTarget | undefined =
      activeAttachment
        ? {
            targetFilePath: activeAttachment.path,
            mode: activeAttachment.mode,
            selectionRange: activeAttachment.selectionRange,
            expectedContent: activeAttachment.content,
            expectedFullContent: fileContent,
          }
        : filePath
          ? {
              targetFilePath: filePath,
              mode: 'file',
              expectedContent: fileContent,
              expectedFullContent: fileContent,
            }
          : undefined;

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
    voiceHint = null;
    if (!overridePrompt) {
      promptInput = '';
    }

    const priorHistory: AiChatMessage[] = entries.map((e) => ({
      role: e.role,
      content: e.text,
    }));

    const userEntryId = nextId++;
    const assistantEntryId = nextId++;

    entries = [
      ...entries,
      { id: userEntryId, role: 'user', text: rawPrompt },
      { id: assistantEntryId, role: 'assistant', text: '', editTarget: capturedTarget },
    ];

    streaming = true;
    abortController = new AbortController();
    const provider = createAiProvider(activeProviderId);
    let accumulated = '';

    try {
      for await (const ev of provider.streamChat({
        apiKey,
        model,
        ...(customBaseUrl ? { baseUrl: customBaseUrl } : {}),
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
        const beforeText = capturedTarget?.expectedContent ?? fileContent;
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

  async function runApply(entryId: number, request: AiApplyRequest): Promise<void> {
    const result = await onApplyCode(request);
    if (result.status === 'applied') {
      entries = entries.map((item) =>
        item.id === entryId ? { ...item, applied: true } : item,
      );
      appliedNotice = true;
      pendingConflict = null;
      return;
    }

    if (result.reason === 'file_missing') {
      errorMessage = $t('ai.conflictFileMissing');
      pendingConflict = null;
      return;
    }

    pendingConflict = {
      entryId,
      request,
      reason: result.reason,
    };
  }

  async function handleApplyDiff(entry: UiChatEntry): Promise<void> {
    if (!entry.proposedCode) return;
    const target: CapturedEditTarget | undefined =
      entry.editTarget ??
      (filePath
        ? {
            targetFilePath: filePath,
            mode: 'file',
            expectedContent: fileContent,
            expectedFullContent: fileContent,
          }
        : undefined);
    if (!target) return;

    await runApply(entry.id, {
      ...target,
      proposedCode: entry.proposedCode,
      force: false,
    });
  }

  function handleDiscardDiff(entryId: number): void {
    entries = entries.map((item) =>
      item.id === entryId ? { ...item, proposedCode: null, diffLines: undefined } : item,
    );
  }
</script>

<section class="ai-panel" data-testid="ai-panel">
  {#if !keyStatus.present}
    <div class="empty-block" data-testid="ai-needs-key-state">
      <h3 class="empty-title">{$t('ai.emptyNeedKeyTitle')}</h3>
      <p class="empty-desc">{$t('ai.emptyNeedKeyDesc')}</p>
      <Button
        variant="secondary"
        testId="ai-open-settings-btn"
        onclick={onOpenSettings}
      >
        {$t('ai.openSettingsBtn')}
      </Button>
    </div>
  {:else if !keyStatus.unlocked}
    <div class="empty-block" data-testid="ai-locked-state">
      <p class="empty-desc">{$t('ai.unlockPrompt')}</p>
      <div class="unlock-row">
        <input
          type="password"
          class="text-input"
          bind:value={unlockPassInput}
          placeholder={$t('ai.passphrasePlaceholder')}
          aria-label={$t('ai.passphraseLabel')}
          autocomplete="off"
          data-testid="ai-panel-unlock-input"
        />
        <Button
          variant="primary"
          testId="ai-panel-unlock-btn"
          onclick={handleUnlock}
        >
          {$t('ai.unlockKeyBtn')}
        </Button>
      </div>
      {#if unlockError}
        <p class="err-banner" role="alert">{unlockError}</p>
      {/if}
    </div>
  {:else}
    {#if attachment}
      <div class="context-card" data-testid="ai-context-preview">
        <div class="context-top">
          <div class="context-toggle">
            <Checkbox
              bind:checked={includeContext}
              label={attachment.mode === 'selection'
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
              testId="ai-include-context-checkbox"
            />
          </div>
          <Button
            variant="secondary"
            testId="ai-inspect-context-btn"
            onclick={() => {
              inspectContextOpen = !inspectContextOpen;
            }}
          >
            {$t('ai.inspectContextBtn')}
          </Button>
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
                  <Button
                    variant="primary"
                    testId="ai-apply-diff-btn"
                    onclick={() => void handleApplyDiff(entry)}
                  >
                    {$t('ai.applyDiffBtn')}
                  </Button>
                  <Button
                    variant="secondary"
                    testId="ai-discard-diff-btn"
                    onclick={() => handleDiscardDiff(entry.id)}
                  >
                    {$t('ai.discardDiffBtn')}
                  </Button>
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

    <div class="composer-dock">
      <div class="quick-actions">
        <Button
          variant="secondary"
          disabled={streaming || !filePath}
          testId="ai-action-explain"
          onclick={() => void sendPrompt(buildQuickPrompt('explain'))}
        >
          {$t('ai.quickExplain')}
        </Button>
        <Button
          variant="secondary"
          disabled={streaming || !filePath}
          testId="ai-action-fix"
          onclick={() => void sendPrompt(buildQuickPrompt('fix'))}
        >
          {$t('ai.quickFix')}
        </Button>
        <Button
          variant="secondary"
          disabled={streaming || !filePath}
          testId="ai-action-tests"
          onclick={() => void sendPrompt(buildQuickPrompt('tests'))}
        >
          {$t('ai.quickTests')}
        </Button>
      </div>

      {#if voiceHint}
        <div class="voice-hint" role="status" data-testid="ai-voice-hint">{voiceHint}</div>
      {/if}

      <form
        class="composer"
        onsubmit={(e) => {
          e.preventDefault();
          void sendPrompt();
        }}
      >
        <textarea
          bind:this={promptEl}
          class="prompt-input"
          rows="2"
          bind:value={promptInput}
          placeholder={$t('ai.promptPlaceholder')}
          aria-label={$t('ai.promptPlaceholder')}
          disabled={streaming}
          data-testid="ai-prompt-input"
        ></textarea>
        <button
          type="button"
          class="mic-btn"
          class:is-active={voiceListening}
          aria-label={voiceListening ? $t('voice.listening') : $t('voice.micAriaLabel')}
          aria-pressed={voiceListening}
          disabled={streaming}
          data-testid="ai-mic-btn"
          onclick={handleMicClick}
        >
          <Icon name="mic" size={18} />
        </button>
        {#if streaming}
          <Button
            variant="destructive"
            testId="ai-stop-btn"
            onclick={handleStop}
          >
            {$t('ai.stopBtn')}
          </Button>
        {:else}
          <Button
            variant="primary"
            type="submit"
            disabled={!promptInput.trim()}
            testId="ai-send-btn"
          >
            {$t('ai.sendBtn')}
          </Button>
        {/if}
      </form>
    </div>
  {/if}
</section>

<ConfirmDialog
  open={pendingConflict !== null}
  title={$t('ai.conflictTitle')}
  message={pendingConflict?.reason === 'range_changed'
    ? $t('ai.conflictRangeChanged')
    : $t('ai.conflictFileChanged')}
  confirmLabel={$t('ai.conflictReplaceBtn')}
  destructive={true}
  testId="ai-conflict-dialog"
  onConfirm={async () => {
    if (!pendingConflict) return;
    await runApply(pendingConflict.entryId, {
      ...pendingConflict.request,
      force: true,
    });
  }}
  onClose={() => {
    pendingConflict = null;
  }}
/>

<style>
  .ai-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    height: 100%;
    padding: var(--space-3);
    overflow: hidden;
    background-color: var(--bg-primary);
    color: var(--text-primary);
  }

  .empty-block {
    margin: auto 0;
    padding: var(--space-4);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    align-items: flex-start;
  }

  .empty-title {
    margin: 0;
    font-size: var(--text-lg);
    font-weight: var(--weight-semibold);
    color: var(--text-primary);
  }

  .empty-desc {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    line-height: 1.5;
  }

  .unlock-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    width: 100%;
  }

  .context-card {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .context-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .context-toggle {
    min-width: 0;
    flex: 1 1 180px;
  }

  .context-body {
    margin: 0;
    max-height: 132px;
    overflow: auto;
    padding: var(--space-2);
    border-radius: var(--radius-sm);
    background-color: var(--bg-primary);
    font-size: var(--text-xs);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .chat-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .chat-msg {
    padding: var(--space-3);
    border-radius: var(--radius-md);
    font-size: var(--text-sm);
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
  }

  .diff-box {
    margin-top: var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background-color: var(--bg-primary);
    overflow: hidden;
  }

  .diff-header {
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-secondary);
    background-color: var(--bg-elevated);
    border-bottom: 1px solid var(--border-hairline);
  }

  .diff-lines {
    margin: 0;
    padding: var(--space-2);
    font-size: var(--text-xs);
    overflow-x: auto;
  }

  .diff-line {
    display: block;
    padding: 0 var(--space-1);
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
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-top: 1px solid var(--border-hairline);
  }

  .no-autorun-note {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .usage-bar {
    font-size: var(--text-xs);
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .composer-dock {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex-shrink: 0;
    padding-top: var(--space-2);
    border-top: 1px solid var(--border-hairline);
  }

  .quick-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .composer {
    display: flex;
    align-items: flex-end;
    gap: var(--space-2);
    min-width: 0;
  }

  .prompt-input,
  .text-input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background-color: var(--bg-primary);
    color: var(--text-primary);
    font-size: var(--text-input);
    resize: none;
  }

  .err-banner {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--color-crimson-soft);
    color: var(--color-crimson);
    font-size: var(--text-sm);
    flex-shrink: 0;
  }

  .ok-banner {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--color-emerald-soft);
    color: var(--color-emerald);
    font-size: var(--text-sm);
    flex-shrink: 0;
  }

  .voice-hint {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background-color: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    line-height: 1.4;
  }

  .mic-btn {
    flex: 0 0 auto;
    width: var(--touch-target);
    height: var(--touch-target);
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background-color: var(--bg-control);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .mic-btn:active {
    background-color: var(--bg-control-hover);
    transform: scale(0.97);
  }

  .mic-btn.is-active {
    border-color: var(--accent);
    background-color: var(--accent-soft);
    color: var(--accent);
  }

  .mic-btn:disabled {
    opacity: 0.48;
  }
</style>
