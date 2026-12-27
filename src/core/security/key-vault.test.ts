import { describe, expect, it } from 'vitest';
import { SecretVault, SecretVaultError, redactSecrets } from './key-vault';

describe('SecretVault (WebCrypto AES-GCM / PBKDF2)', () => {
  it('encrypts secrets with a non-extractable device key and never stores plaintext', async () => {
    const vault = new SecretVault({ forceMemory: true });

    const status = await vault.setSecret('ai-anthropic', 'sk-ant-api03-supersecret123');
    expect(status.present).toBe(true);
    expect(status.mode).toBe('device');
    expect(status.unlocked).toBe(true);

    // Underlying CryptoKey cannot be exported to raw bytes
    const rawState = vault as unknown as {
      memKeys: Map<string, CryptoKey>;
      memSecrets: Map<string, { ciphertextB64: string }>;
    };
    const storedKey = rawState.memKeys.get('ai-anthropic');
    expect(storedKey?.extractable).toBe(false);
    const storedRecord = rawState.memSecrets.get('ai-anthropic');
    expect(storedRecord?.ciphertextB64).toBeTruthy();
    expect(storedRecord?.ciphertextB64).not.toContain('supersecret');

    expect(await vault.getSecret('ai-anthropic')).toBe('sk-ant-api03-supersecret123');

    await vault.deleteSecret('ai-anthropic');
    expect((await vault.getStatus('ai-anthropic')).present).toBe(false);
  });

  it('supports PBKDF2 passphrase encryption, lock, wrong passphrase error, and unlock', async () => {
    const vault = new SecretVault({ forceMemory: true });

    await vault.setSecret('ai-gemini', 'AIzaSyTestSecretKeyValue123456', {
      passphrase: 'correct-horse-battery',
    });

    // Unlocked immediately in memory after saving
    expect(await vault.getSecret('ai-gemini')).toBe('AIzaSyTestSecretKeyValue123456');

    // Lock clears in-memory derived key
    vault.lockSecret('ai-gemini');
    const lockedStatus = await vault.getStatus('ai-gemini');
    expect(lockedStatus).toMatchObject({ present: true, mode: 'passphrase', unlocked: false });

    await expect(vault.getSecret('ai-gemini')).rejects.toThrow(SecretVaultError);

    // Wrong passphrase rejects cleanly
    await expect(vault.unlockSecret('ai-gemini', 'wrong-pass')).rejects.toThrow(
      'Incorrect passphrase.',
    );

    // Correct passphrase decrypts and restores unlocked status
    expect(await vault.unlockSecret('ai-gemini', 'correct-horse-battery')).toBe(
      'AIzaSyTestSecretKeyValue123456',
    );
    expect((await vault.getStatus('ai-gemini')).unlocked).toBe(true);

    await vault.clearAll();
    expect((await vault.getStatus('ai-gemini')).present).toBe(false);
  });

  it('redacts known key patterns and caller secrets from output text', () => {
    const sample =
      'Header failed with sk-ant-secret123456 and github_pat_1234567890abcd and my-custom-token';
    const clean = redactSecrets(sample, ['my-custom-token']);
    expect(clean).not.toContain('sk-ant-secret123456');
    expect(clean).not.toContain('github_pat_1234567890abcd');
    expect(clean).not.toContain('my-custom-token');
    expect(clean).toBe('Header failed with [REDACTED] and [REDACTED] and [REDACTED]');
  });

  it('notifies subscribers when a secret changes, locks, unlocks, or is deleted', async () => {
    const vault = new SecretVault({ forceMemory: true });
    const events: string[] = [];
    const unsubscribe = vault.onChange((slot) => events.push(slot));

    await vault.setSecret('ai-anthropic', 'sk-ant-test-key-123456', {
      passphrase: 'pw',
    });
    vault.lockSecret('ai-anthropic');
    await vault.unlockSecret('ai-anthropic', 'pw');
    await vault.deleteSecret('ai-anthropic');
    await vault.clearAll();
    unsubscribe();

    await vault.setSecret('ai-gemini', 'AIzaTestKey1234567890');

    expect(events).toEqual([
      'ai-anthropic',
      'ai-anthropic',
      'ai-anthropic',
      'ai-anthropic',
      '*',
    ]);
  });
});
