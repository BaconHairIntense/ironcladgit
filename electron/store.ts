import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDefaultConfig,
  createEmptyLimitState,
  getLocalDateKey,
  isSettingsCurrentlyLocked,
  normalizeAppProcess,
  normalizeDomain,
  reconcileRuntimeState,
} from '../shared/engine';
import type {
  BlockRule,
  LockUpdatePayload,
  PersistedConfig,
  PublicLockState,
  SystemConfig,
} from '../shared/types';

// Unambiguous high-contrast character set (excludes 0/O, 1/l/I for fair manual typing)
const PASSPHRASE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export class LocalConfigStore {
  public readonly filePath: string;
  private config: PersistedConfig;
  private activeChallengePassphrase: string | null = null;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.filePath = path.join(userDataDir, 'config.json');
    this.config = this.loadFromDisk();
    if (reconcileRuntimeState(this.config, Date.now())) {
      this.saveToDisk();
    }
  }

  private loadFromDisk(): PersistedConfig {
    try {
      if (!fs.existsSync(this.filePath)) {
        const defaults = createDefaultConfig();
        this.writeAtomic(defaults);
        return defaults;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedConfig>;
      const defaults = createDefaultConfig();

      return {
        version: 1,
        blocks: Array.isArray(parsed.blocks) ? parsed.blocks : defaults.blocks,
        limitStates:
          parsed.limitStates && typeof parsed.limitStates === 'object'
            ? parsed.limitStates
            : defaults.limitStates,
        lock: {
          ...defaults.lock,
          ...(parsed.lock ?? {}),
        },
        system: {
          ...defaults.system,
          ...(parsed.system ?? {}),
        },
      };
    } catch {
      const defaults = createDefaultConfig();
      this.writeAtomic(defaults);
      return defaults;
    }
  }

  private writeAtomic(data: PersistedConfig): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  public saveToDisk(): void {
    this.writeAtomic(this.config);
  }

  public getConfig(): PersistedConfig {
    return this.config;
  }

  public reconcile(nowMs: number = Date.now()): boolean {
    const changed = reconcileRuntimeState(this.config, nowMs);
    if (changed) {
      this.saveToDisk();
    }
    return changed;
  }

  public isLocked(nowMs: number = Date.now()): boolean {
    return isSettingsCurrentlyLocked(this.config.lock, nowMs);
  }

  public getPublicLockState(nowMs: number = Date.now()): PublicLockState {
    const lock = this.config.lock;
    return {
      enabled: lock.enabled,
      method: lock.method,
      hasPinConfigured: Boolean(lock.pinHash && lock.pinSalt),
      passphraseLength: lock.passphraseLength,
      delayMinutes: lock.delayMinutes,
      unlockDurationMinutes: lock.unlockDurationMinutes,
      pendingUnlockAt: lock.pendingUnlockAt,
      unlockedUntil: lock.unlockedUntil,
      isLocked: isSettingsCurrentlyLocked(lock, nowMs),
    };
  }

  public saveBlock(
    input: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    if (input.id && this.isLocked(nowMs)) {
      return {
        ok: false,
        error: 'Settings are locked. Unlock settings before editing existing blocks.',
      };
    }

    const name = input.name.trim();
    if (!name) {
      return { ok: false, error: 'Block name is required.' };
    }

    const websites = Array.from(
      new Set(
        input.websites
          .map((w) => normalizeDomain(w))
          .filter((w): w is string => Boolean(w)),
      ),
    );

    const apps: string[] = [];
    const seenApps = new Set<string>();
    for (const rawApp of input.apps) {
      const normalized = normalizeAppProcess(rawApp);
      if (normalized.value && !seenApps.has(normalized.value.toLowerCase())) {
        seenApps.add(normalized.value.toLowerCase());
        apps.push(normalized.value);
      }
    }

    if (websites.length === 0 && apps.length === 0) {
      return { ok: false, error: 'Add at least one website domain or desktop executable.' };
    }

    if (input.mode === 'strict' && !input.strictConfig.alwaysOn) {
      if (input.strictConfig.days.length === 0) {
        return { ok: false, error: 'Select at least one day for a scheduled Strict block.' };
      }
      if (input.strictConfig.windows.length === 0) {
        return { ok: false, error: 'Add at least one time window for a scheduled Strict block.' };
      }
    }

    if (input.mode === 'limit') {
      if (input.limitConfig.dailyQuotaMinutes < 1 || input.limitConfig.sessionDurationMinutes < 1) {
        return { ok: false, error: 'Daily quota and session length must be at least 1 minute.' };
      }
      if (input.limitConfig.maxSessionsPerDay < 1) {
        return { ok: false, error: 'Maximum sessions per day must be at least 1.' };
      }
    }

    if (input.id) {
      const idx = this.config.blocks.findIndex((b) => b.id === input.id);
      if (idx === -1) {
        return { ok: false, error: 'Block not found.' };
      }
      const existing = this.config.blocks[idx];
      this.config.blocks[idx] = {
        ...existing,
        name,
        enabled: input.enabled,
        mode: input.mode,
        websites,
        apps,
        strictConfig: input.strictConfig,
        limitConfig: input.limitConfig,
        updatedAt: nowMs,
      };
    } else {
      const id = crypto.randomUUID();
      this.config.blocks.push({
        id,
        name,
        enabled: input.enabled,
        mode: input.mode,
        websites,
        apps,
        strictConfig: input.strictConfig,
        limitConfig: input.limitConfig,
        createdAt: nowMs,
        updatedAt: nowMs,
      });
      if (input.mode === 'limit') {
        this.config.limitStates[id] = createEmptyLimitState(nowMs);
      }
    }

    this.saveToDisk();
    return { ok: true };
  }

  public deleteBlock(blockId: string): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    if (this.isLocked(nowMs)) {
      return { ok: false, error: 'Settings are locked. Unlock settings before deleting blocks.' };
    }
    this.config.blocks = this.config.blocks.filter((b) => b.id !== blockId);
    delete this.config.limitStates[blockId];
    this.saveToDisk();
    return { ok: true };
  }

  public toggleBlock(blockId: string, enabled: boolean): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    if (this.isLocked(nowMs)) {
      return { ok: false, error: 'Settings are locked. Unlock settings before changing block state.' };
    }
    const block = this.config.blocks.find((b) => b.id === blockId);
    if (!block) return { ok: false, error: 'Block not found.' };
    block.enabled = enabled;
    block.updatedAt = nowMs;
    this.saveToDisk();
    return { ok: true };
  }

  public startSession(blockId: string): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    const block = this.config.blocks.find((b) => b.id === blockId);
    if (!block) return { ok: false, error: 'Block not found.' };
    if (!block.enabled) return { ok: false, error: 'Block is currently disabled.' };
    if (block.mode !== 'limit') {
      return { ok: false, error: 'Only Limit blocks support timed sessions.' };
    }

    const todayKey = getLocalDateKey(nowMs);
    let state = this.config.limitStates[block.id];
    if (!state || state.dateKey !== todayKey) {
      state = createEmptyLimitState(nowMs);
      this.config.limitStates[block.id] = state;
    }

    if (state.activeSession && nowMs < state.activeSession.endsAt) {
      return { ok: false, error: 'A session is already active for this block.' };
    }

    if (state.cooldownUntil !== null && nowMs < state.cooldownUntil) {
      return { ok: false, error: 'Cooldown spacing is active before the next session.' };
    }

    const dailyQuotaSec = Math.max(60, block.limitConfig.dailyQuotaMinutes * 60);
    const remainingQuotaSec = Math.max(0, dailyQuotaSec - state.usedSecondsToday);
    if (remainingQuotaSec <= 0) {
      return { ok: false, error: 'Daily time quota has been exhausted.' };
    }

    if (state.sessionsUsedToday >= block.limitConfig.maxSessionsPerDay) {
      return { ok: false, error: 'Daily session count limit has been reached.' };
    }

    const sessionDurationSec = Math.min(
      block.limitConfig.sessionDurationMinutes * 60,
      remainingQuotaSec,
    );

    state.activeSession = {
      startedAt: nowMs,
      endsAt: nowMs + sessionDurationSec * 1000,
    };
    state.cooldownUntil = null;
    this.saveToDisk();
    return { ok: true };
  }

  public stopSession(blockId: string): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    const block = this.config.blocks.find((b) => b.id === blockId);
    if (!block) return { ok: false, error: 'Block not found.' };

    const state = this.config.limitStates[block.id];
    if (!state || !state.activeSession) {
      return { ok: false, error: 'No active session is running for this block.' };
    }

    const elapsedSec = Math.max(1, Math.round((nowMs - state.activeSession.startedAt) / 1000));
    state.usedSecondsToday += elapsedSec;
    state.sessionsUsedToday += 1;
    state.activeSession = null;

    if (block.limitConfig.spacingEnabled && block.limitConfig.spacingMinutes > 0) {
      state.cooldownUntil = nowMs + block.limitConfig.spacingMinutes * 60 * 1000;
    } else {
      state.cooldownUntil = null;
    }

    this.saveToDisk();
    return { ok: true };
  }

  public updateLockConfig(payload: LockUpdatePayload): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    if (this.isLocked(nowMs)) {
      return { ok: false, error: 'Unlock Settings Lock first to change protection rules.' };
    }

    const lock = this.config.lock;

    if (payload.enabled && payload.method === 'pin') {
      if (payload.newPin) {
        if (!/^\d{4,8}$/.test(payload.newPin)) {
          return { ok: false, error: 'PIN must be between 4 and 8 digits.' };
        }
        const salt = crypto.randomBytes(16).toString('hex');
        const derived = crypto.scryptSync(payload.newPin, salt, 64).toString('hex');
        lock.pinSalt = salt;
        lock.pinHash = derived;
      } else if (!lock.pinHash || !lock.pinSalt) {
        return { ok: false, error: 'Enter a 4–8 digit PIN before enabling PIN lock.' };
      }
    }

    lock.enabled = payload.enabled;
    lock.method = payload.method;
    lock.passphraseLength = Math.max(16, Math.min(64, Math.round(payload.passphraseLength)));
    lock.delayMinutes = Math.max(1, Math.min(1440, Math.round(payload.delayMinutes)));
    lock.unlockDurationMinutes = Math.max(1, Math.min(120, Math.round(payload.unlockDurationMinutes)));
    lock.pendingUnlockAt = null;
    // Enabling lock immediately arms it; disabling clears temporary unlock window
    lock.unlockedUntil = null;
    this.activeChallengePassphrase = null;

    this.saveToDisk();
    return { ok: true };
  }

  public generatePassphraseChallenge(): { ok: boolean; passphrase?: string; error?: string } {
    const lock = this.config.lock;
    if (!lock.enabled || lock.method !== 'passphrase') {
      return { ok: false, error: 'Passphrase lock is not currently active.' };
    }

    const len = Math.max(16, Math.min(64, lock.passphraseLength));
    const bytes = crypto.randomBytes(len);
    let result = '';
    for (let i = 0; i < len; i += 1) {
      result += PASSPHRASE_ALPHABET[bytes[i] % PASSPHRASE_ALPHABET.length];
    }
    this.activeChallengePassphrase = result;
    return { ok: true, passphrase: result };
  }

  public verifyUnlock(payload: { pin?: string; passphrase?: string }): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    const lock = this.config.lock;

    if (!lock.enabled) {
      return { ok: true };
    }

    if (lock.method === 'pin') {
      const candidate = (payload.pin ?? '').trim();
      if (!lock.pinHash || !lock.pinSalt) {
        return { ok: false, error: 'No PIN hash found in local config.' };
      }
      const derivedBuf = crypto.scryptSync(candidate, lock.pinSalt, 64);
      const storedBuf = Buffer.from(lock.pinHash, 'hex');
      if (
        derivedBuf.length !== storedBuf.length ||
        !crypto.timingSafeEqual(derivedBuf, storedBuf)
      ) {
        return { ok: false, error: 'Incorrect PIN code.' };
      }
      lock.unlockedUntil = nowMs + lock.unlockDurationMinutes * 60 * 1000;
      this.saveToDisk();
      return { ok: true };
    }

    if (lock.method === 'passphrase') {
      if (!this.activeChallengePassphrase) {
        return { ok: false, error: 'Generate a passphrase challenge first.' };
      }
      const candidate = payload.passphrase ?? '';
      const a = Buffer.from(candidate, 'utf8');
      const b = Buffer.from(this.activeChallengePassphrase, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return { ok: false, error: 'Passphrase does not match character-for-character.' };
      }
      this.activeChallengePassphrase = null;
      lock.unlockedUntil = nowMs + lock.unlockDurationMinutes * 60 * 1000;
      this.saveToDisk();
      return { ok: true };
    }

    return { ok: false, error: 'Delayed unlock timer cannot be bypassed directly.' };
  }

  public startDelayUnlock(): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    const lock = this.config.lock;

    if (!lock.enabled || lock.method !== 'delay') {
      return { ok: false, error: 'Delayed unlock timer is not active.' };
    }

    if (lock.pendingUnlockAt !== null && nowMs < lock.pendingUnlockAt) {
      return { ok: true };
    }

    lock.pendingUnlockAt = nowMs + lock.delayMinutes * 60 * 1000;
    this.saveToDisk();
    return { ok: true };
  }

  public hasPendingDelayUnlock(): boolean {
    const lock = this.config.lock;
    return lock.enabled && lock.method === 'delay' && lock.pendingUnlockAt !== null;
  }

  public restartDelayUnlock(): { ok: boolean; restarted: boolean; error?: string } {
    const nowMs = Date.now();
    const lock = this.config.lock;
    if (!lock.enabled || lock.method !== 'delay' || lock.pendingUnlockAt === null) {
      return { ok: true, restarted: false };
    }
    lock.pendingUnlockAt = nowMs + lock.delayMinutes * 60 * 1000;
    this.saveToDisk();
    return { ok: true, restarted: true };
  }

  public cancelDelayUnlock(): { ok: boolean; error?: string } {
    const lock = this.config.lock;
    lock.pendingUnlockAt = null;
    this.saveToDisk();
    return { ok: true };
  }

  public lockNow(): { ok: boolean; error?: string } {
    const lock = this.config.lock;
    if (!lock.enabled) {
      return { ok: false, error: 'Enable Settings Lock first.' };
    }
    lock.unlockedUntil = null;
    lock.pendingUnlockAt = null;
    this.activeChallengePassphrase = null;
    this.saveToDisk();
    return { ok: true };
  }

  public updateSystemConfig(partial: Partial<SystemConfig>): { ok: boolean; error?: string } {
    const nowMs = Date.now();
    this.reconcile(nowMs);
    if (this.isLocked(nowMs)) {
      return { ok: false, error: 'Settings are locked. Unlock settings before changing system paths.' };
    }
    this.config.system = {
      ...this.config.system,
      ...partial,
    };
    this.saveToDisk();
    return { ok: true };
  }
}
