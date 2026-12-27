import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export const SECRETS_DB_NAME = 'pocket-ide-secrets';
export const SECRETS_DB_VERSION = 1;
const PBKDF2_ITERATIONS = 210_000;

export type SecretProtectionMode = 'device' | 'passphrase';

export type SecretVaultErrorCode =
  | 'empty_secret'
  | 'missing_passphrase'
  | 'locked'
  | 'invalid_passphrase'
  | 'not_found'
  | 'crypto_unavailable';

export class SecretVaultError extends Error {
  readonly code: SecretVaultErrorCode;

  constructor(code: SecretVaultErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'SecretVaultError';
    this.code = code;
  }
}

export interface SecretStatus {
  present: boolean;
  mode: SecretProtectionMode | null;
  unlocked: boolean;
  updatedAt?: number;
}

interface StoredSecretRecord {
  slot: string;
  mode: SecretProtectionMode;
  ivB64: string;
  saltB64?: string;
  ciphertextB64: string;
  updatedAt: number;
}

interface PocketIdeSecretsDB extends DBSchema {
  keys: {
    key: string;
    value: CryptoKey;
  };
  secrets: {
    key: string;
    value: StoredSecretRecord;
  };
}

export interface SecretVaultOptions {
  dbName?: string;
  forceMemory?: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtle(): SubtleCrypto {
  if (
    typeof globalThis.crypto === 'undefined' ||
    typeof globalThis.crypto.subtle === 'undefined'
  ) {
    throw new SecretVaultError('crypto_unavailable', 'WebCrypto API is unavailable.');
  }
  return globalThis.crypto.subtle;
}

async function generateDeviceKey(): Promise<CryptoKey> {
  const subtle = getSubtle();
  return subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // Non-extractable key
    ['encrypt', 'decrypt'],
  );
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    'raw',
    textEncoder.encode(passphrase),
    'PBKDF2',
    false, // Non-extractable
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false, // Non-extractable
    ['encrypt', 'decrypt'],
  );
}

export class SecretVault {
  private readonly dbName: string;
  private readonly forceMemory: boolean;
  private db: IDBPDatabase<PocketIdeSecretsDB> | null = null;
  private openPromise: Promise<void> | null = null;
  private usingMemory = false;

  private readonly memKeys = new Map<string, CryptoKey>();
  private readonly memSecrets = new Map<string, StoredSecretRecord>();
  private readonly unlockedPassphraseKeys = new Map<string, CryptoKey>();
  private readonly changeListeners = new Set<(slot: string) => void>();

  constructor(options: SecretVaultOptions = {}) {
    this.dbName = options.dbName ?? SECRETS_DB_NAME;
    this.forceMemory = options.forceMemory ?? false;
  }

  onChange(listener: (slot: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private notifyChange(slot: string): void {
    for (const listener of this.changeListeners) {
      listener(slot);
    }
  }

  private async open(): Promise<void> {
    if (this.db || this.usingMemory) return;
    if (this.openPromise) return this.openPromise;

    this.openPromise = (async () => {
      if (this.forceMemory || typeof indexedDB === 'undefined') {
        this.usingMemory = true;
        return;
      }

      this.db = await openDB<PocketIdeSecretsDB>(this.dbName, SECRETS_DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('keys')) {
            db.createObjectStore('keys');
          }
          if (!db.objectStoreNames.contains('secrets')) {
            db.createObjectStore('secrets', { keyPath: 'slot' });
          }
        },
      });
    })();

    try {
      await this.openPromise;
    } catch (err) {
      this.openPromise = null;
      throw err;
    }
  }

  private async getRecord(slot: string): Promise<StoredSecretRecord | undefined> {
    await this.open();
    if (this.usingMemory || !this.db) {
      return this.memSecrets.get(slot);
    }
    return this.db.get('secrets', slot);
  }

  private async putRecord(record: StoredSecretRecord): Promise<void> {
    await this.open();
    if (this.usingMemory || !this.db) {
      this.memSecrets.set(record.slot, record);
      return;
    }
    await this.db.put('secrets', record);
  }

  private async getDeviceKey(slot: string): Promise<CryptoKey | undefined> {
    await this.open();
    if (this.usingMemory || !this.db) {
      return this.memKeys.get(slot);
    }
    return this.db.get('keys', slot);
  }

  private async putDeviceKey(slot: string, key: CryptoKey): Promise<void> {
    await this.open();
    if (this.usingMemory || !this.db) {
      this.memKeys.set(slot, key);
      return;
    }
    await this.db.put('keys', key, slot);
  }

  async setSecret(
    slot: string,
    plaintext: string,
    options?: { passphrase?: string },
  ): Promise<SecretStatus> {
    const trimmed = plaintext.trim();
    if (!trimmed) {
      throw new SecretVaultError('empty_secret', 'Secret value cannot be empty.');
    }

    const subtle = getSubtle();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const passphrase = options?.passphrase?.trim();

    this.unlockedPassphraseKeys.delete(slot);

    let key: CryptoKey;
    let mode: SecretProtectionMode;
    let saltB64: string | undefined;

    if (passphrase) {
      mode = 'passphrase';
      const salt = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
      saltB64 = bytesToBase64(salt);
      key = await derivePassphraseKey(passphrase, salt);
      this.unlockedPassphraseKeys.set(slot, key);
    } else {
      mode = 'device';
      key = (await this.getDeviceKey(slot)) ?? (await generateDeviceKey());
      await this.putDeviceKey(slot, key);
    }

    const encrypted = new Uint8Array(
      await subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(trimmed)),
    );

    const updatedAt = Date.now();
    await this.putRecord({
      slot,
      mode,
      ivB64: bytesToBase64(iv),
      ...(saltB64 ? { saltB64 } : {}),
      ciphertextB64: bytesToBase64(encrypted),
      updatedAt,
    });

    this.notifyChange(slot);

    return {
      present: true,
      mode,
      unlocked: true,
      updatedAt,
    };
  }

  async getStatus(slot: string): Promise<SecretStatus> {
    const record = await this.getRecord(slot);
    if (!record) {
      return { present: false, mode: null, unlocked: false };
    }
    return {
      present: true,
      mode: record.mode,
      unlocked:
        record.mode === 'device' ? true : this.unlockedPassphraseKeys.has(slot),
      updatedAt: record.updatedAt,
    };
  }

  async unlockSecret(slot: string, passphrase: string): Promise<string> {
    const record = await this.getRecord(slot);
    if (!record) {
      throw new SecretVaultError('not_found', `No secret stored for "${slot}".`);
    }
    if (record.mode !== 'passphrase' || !record.saltB64) {
      return this.getSecret(slot);
    }
    const cleanPassphrase = passphrase.trim();
    if (!cleanPassphrase) {
      throw new SecretVaultError('missing_passphrase', 'Passphrase is required.');
    }

    const subtle = getSubtle();
    const derived = await derivePassphraseKey(cleanPassphrase, base64ToBytes(record.saltB64));
    try {
      const plainBuf = await subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(record.ivB64) },
        derived,
        base64ToBytes(record.ciphertextB64),
      );
      this.unlockedPassphraseKeys.set(slot, derived);
      this.notifyChange(slot);
      return textDecoder.decode(plainBuf);
    } catch {
      throw new SecretVaultError('invalid_passphrase', 'Incorrect passphrase.');
    }
  }

  async getSecret(slot: string): Promise<string> {
    const record = await this.getRecord(slot);
    if (!record) {
      throw new SecretVaultError('not_found', `No secret stored for "${slot}".`);
    }

    const key =
      record.mode === 'passphrase'
        ? this.unlockedPassphraseKeys.get(slot)
        : await this.getDeviceKey(slot);

    if (!key) {
      throw new SecretVaultError(
        record.mode === 'passphrase' ? 'locked' : 'not_found',
        record.mode === 'passphrase'
          ? 'Secret is locked; enter passphrase to unlock.'
          : 'Device key unavailable.',
      );
    }

    const subtle = getSubtle();
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(record.ivB64) },
      key,
      base64ToBytes(record.ciphertextB64),
    );
    return textDecoder.decode(plainBuf);
  }

  lockSecret(slot: string): void {
    this.unlockedPassphraseKeys.delete(slot);
    this.notifyChange(slot);
  }

  async deleteSecret(slot: string): Promise<void> {
    await this.open();
    this.unlockedPassphraseKeys.delete(slot);
    if (this.usingMemory || !this.db) {
      this.memSecrets.delete(slot);
      this.memKeys.delete(slot);
      this.notifyChange(slot);
      return;
    }
    const tx = this.db.transaction(['secrets', 'keys'], 'readwrite');
    await Promise.all([
      tx.objectStore('secrets').delete(slot),
      tx.objectStore('keys').delete(slot),
      tx.done,
    ]);
    this.notifyChange(slot);
  }

  async clearAll(): Promise<void> {
    await this.open();
    this.unlockedPassphraseKeys.clear();
    if (this.usingMemory || !this.db) {
      this.memSecrets.clear();
      this.memKeys.clear();
      this.notifyChange('*');
      return;
    }
    const tx = this.db.transaction(['secrets', 'keys'], 'readwrite');
    await Promise.all([
      tx.objectStore('secrets').clear(),
      tx.objectStore('keys').clear(),
      tx.done,
    ]);
    this.notifyChange('*');
  }
}

let defaultVault: SecretVault | null = null;

export function getDefaultSecretVault(): SecretVault {
  if (!defaultVault) {
    defaultVault = new SecretVault();
  }
  return defaultVault;
}

export async function clearAllSecrets(): Promise<void> {
  await getDefaultSecretVault().clearAll();
}

const KNOWN_KEY_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /github_pat_[A-Za-z0-9_]{12,}/g,
  /ghp_[A-Za-z0-9]{12,}/g,
];

/**
 * Strips known token patterns and explicit secret strings before text enters
 * logs, diagnostics, UI errors, visualizer traces, exports, or AI prompts.
 */
export function redactSecrets(
  text: string,
  extraSecrets: readonly (string | null | undefined)[] = [],
): string {
  if (!text) return text;
  let sanitized = text;
  for (const pattern of KNOWN_KEY_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  for (const raw of extraSecrets) {
    const trimmed = raw?.trim();
    if (trimmed && trimmed.length >= 4) {
      sanitized = sanitized.split(trimmed).join('[REDACTED]');
    }
  }
  return sanitized;
}
