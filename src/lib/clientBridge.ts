import {
  createDefaultConfig,
  createEmptyLimitState,
  DEFAULT_FIREFOX_DIR,
  DEFAULT_WINDOWS_HOSTS_PATH,
  getLocalDateKey,
  isSettingsCurrentlyLocked,
  normalizeAppProcess,
  normalizeDomain,
  reconcileRuntimeState,
} from '../../shared/engine';
import type {
  ActionResult,
  AppStateSnapshot,
  BlockRule,
  ElectronAPI,
  LockUpdatePayload,
  PersistedConfig,
  RunningProcess,
  SystemConfig,
} from '../../shared/types';

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

const LOCAL_STORAGE_KEY = 'ironclad_local_config_v1';
const PASSPHRASE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

async function hashPinWeb(pin: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const data = enc.encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHexWeb(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function createBrowserLocalAdapter(): ElectronAPI {
  const listeners = new Set<(snapshot: AppStateSnapshot) => void>();
  let activeChallengePassphrase: string | null = null;

  const loadConfig = (): PersistedConfig => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return createDefaultConfig();
      const parsed = JSON.parse(raw) as Partial<PersistedConfig>;
      const defaults = createDefaultConfig();
      return {
        version: 1,
        blocks: Array.isArray(parsed.blocks) ? parsed.blocks : defaults.blocks,
        limitStates:
          parsed.limitStates && typeof parsed.limitStates === 'object'
            ? parsed.limitStates
            : defaults.limitStates,
        lock: { ...defaults.lock, ...(parsed.lock ?? {}) },
        system: { ...defaults.system, ...(parsed.system ?? {}) },
      };
    } catch {
      return createDefaultConfig();
    }
  };

  let config = loadConfig();

  const saveConfig = () => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota issues in preview
    }
  };

  const buildSnapshot = (): AppStateSnapshot => {
    const nowMs = Date.now();
    if (reconcileRuntimeState(config, nowMs)) {
      saveConfig();
    }
    const firefoxBase = config.system.firefoxInstallPath.trim() || DEFAULT_FIREFOX_DIR;
    return {
      blocks: config.blocks,
      limitStates: config.limitStates,
      lock: {
        enabled: config.lock.enabled,
        method: config.lock.method,
        hasPinConfigured: Boolean(config.lock.pinHash && config.lock.pinSalt),
        passphraseLength: config.lock.passphraseLength,
        delayMinutes: config.lock.delayMinutes,
        unlockDurationMinutes: config.lock.unlockDurationMinutes,
        pendingUnlockAt: config.lock.pendingUnlockAt,
        unlockedUntil: config.lock.unlockedUntil,
        isLocked: isSettingsCurrentlyLocked(config.lock, nowMs),
      },
      system: config.system,
      runtime: {
        isElectron: false,
        platform: 'browser-preview',
        isAdmin: false,
        hostsPath: DEFAULT_WINDOWS_HOSTS_PATH,
        firefoxPolicyPath: `${firefoxBase}\\distribution\\policies.json`,
        firefoxDetected: false,
        configFilePath: '%APPDATA%\\Ironclad\\config.json (Browser preview uses localStorage)',
        lastSyncAt: null,
        lastError: null,
        lastTerminatedProcesses: [],
        overlayWatcherActive: false,
        overlayWatcherState: 'stopped',
        overlayWatcherError: null,
        overlayLastDetected: null,
        overlayCurrentlyVisible: false,
        overlayMatchedTarget: null,
        overlayMatchedBlockName: null,
        systemFilesHaveIroncladBlocks: false,
      },
    };
  };

  const emit = () => {
    const snap = buildSnapshot();
    listeners.forEach((cb) => cb(snap));
  };

  return {
    async getState() {
      return buildSnapshot();
    },

    async saveBlock(input: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (input.id && isSettingsCurrentlyLocked(config.lock, nowMs)) {
        return {
          ok: false,
          error: 'Settings are locked. Unlock settings before editing existing blocks.',
        };
      }

      const name = input.name.trim();
      if (!name) return { ok: false, error: 'Block name is required.' };

      const websites = Array.from(
        new Set(input.websites.map((w) => normalizeDomain(w)).filter((w): w is string => Boolean(w))),
      );

      const apps: string[] = [];
      const seenApps = new Set<string>();
      for (const rawApp of input.apps) {
        const res = normalizeAppProcess(rawApp);
        if (res.value && !seenApps.has(res.value.toLowerCase())) {
          seenApps.add(res.value.toLowerCase());
          apps.push(res.value);
        }
      }

      if (websites.length === 0 && apps.length === 0) {
        return { ok: false, error: 'Add at least one website domain or desktop executable.' };
      }

      if (input.mode === 'strict' && !input.strictConfig.alwaysOn) {
        if (input.strictConfig.days.length === 0) {
          return { ok: false, error: 'Select at least one active day for this schedule.' };
        }
        if (input.strictConfig.windows.length === 0) {
          return { ok: false, error: 'Add at least one time window.' };
        }
      }

      if (input.id) {
        const idx = config.blocks.findIndex((b) => b.id === input.id);
        if (idx === -1) return { ok: false, error: 'Block not found.' };
        config.blocks[idx] = {
          ...config.blocks[idx],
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
        config.blocks.push({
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
          config.limitStates[id] = createEmptyLimitState(nowMs);
        }
      }

      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async deleteBlock(blockId: string): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (isSettingsCurrentlyLocked(config.lock, nowMs)) {
        return { ok: false, error: 'Settings are locked. Unlock settings before deleting blocks.' };
      }
      config.blocks = config.blocks.filter((b) => b.id !== blockId);
      delete config.limitStates[blockId];
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async toggleBlock(blockId: string, enabled: boolean): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (isSettingsCurrentlyLocked(config.lock, nowMs)) {
        return { ok: false, error: 'Settings are locked. Unlock settings before changing block state.' };
      }
      const block = config.blocks.find((b) => b.id === blockId);
      if (!block) return { ok: false, error: 'Block not found.' };
      block.enabled = enabled;
      block.updatedAt = nowMs;
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async startSession(blockId: string): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      const block = config.blocks.find((b) => b.id === blockId);
      if (!block || block.mode !== 'limit') return { ok: false, error: 'Limit block not found.' };
      if (!block.enabled) return { ok: false, error: 'Enable this block before starting a session.' };

      const todayKey = getLocalDateKey(nowMs);
      let state = config.limitStates[block.id];
      if (!state || state.dateKey !== todayKey) {
        state = createEmptyLimitState(nowMs);
        config.limitStates[block.id] = state;
      }

      if (state.activeSession && nowMs < state.activeSession.endsAt) {
        return { ok: false, error: 'Session is already active.' };
      }
      if (state.cooldownUntil !== null && nowMs < state.cooldownUntil) {
        return { ok: false, error: 'Cooldown spacing is active before the next session.' };
      }

      const dailyQuotaSec = Math.max(60, block.limitConfig.dailyQuotaMinutes * 60);
      const remainingQuotaSec = Math.max(0, dailyQuotaSec - state.usedSecondsToday);
      if (remainingQuotaSec <= 0) {
        return { ok: false, error: 'Daily quota exhausted.' };
      }
      if (state.sessionsUsedToday >= block.limitConfig.maxSessionsPerDay) {
        return { ok: false, error: 'Maximum daily sessions reached.' };
      }

      const durationSec = Math.min(block.limitConfig.sessionDurationMinutes * 60, remainingQuotaSec);
      state.activeSession = {
        startedAt: nowMs,
        endsAt: nowMs + durationSec * 1000,
      };
      state.cooldownUntil = null;
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async stopSession(blockId: string): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      const block = config.blocks.find((b) => b.id === blockId);
      if (!block) return { ok: false, error: 'Block not found.' };

      const state = config.limitStates[block.id];
      if (!state?.activeSession) return { ok: false, error: 'No active session running.' };

      const elapsedSec = Math.max(1, Math.round((nowMs - state.activeSession.startedAt) / 1000));
      state.usedSecondsToday += elapsedSec;
      state.sessionsUsedToday += 1;
      state.activeSession = null;

      if (block.limitConfig.spacingEnabled && block.limitConfig.spacingMinutes > 0) {
        state.cooldownUntil = nowMs + block.limitConfig.spacingMinutes * 60 * 1000;
      } else {
        state.cooldownUntil = null;
      }

      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async updateLockConfig(payload: LockUpdatePayload): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (isSettingsCurrentlyLocked(config.lock, nowMs)) {
        return { ok: false, error: 'Unlock Settings Lock first.' };
      }

      if (payload.enabled && payload.method === 'pin') {
        if (payload.newPin) {
          if (!/^\d{4,8}$/.test(payload.newPin)) {
            return { ok: false, error: 'PIN must be 4 to 8 digits.' };
          }
          const salt = randomHexWeb(16);
          config.lock.pinSalt = salt;
          config.lock.pinHash = await hashPinWeb(payload.newPin, salt);
        } else if (!config.lock.pinHash || !config.lock.pinSalt) {
          return { ok: false, error: 'Enter a 4–8 digit PIN before enabling PIN lock.' };
        }
      }

      config.lock.enabled = payload.enabled;
      config.lock.method = payload.method;
      config.lock.passphraseLength = Math.max(16, Math.min(64, Math.round(payload.passphraseLength)));
      config.lock.delayMinutes = Math.max(1, Math.min(1440, Math.round(payload.delayMinutes)));
      config.lock.unlockDurationMinutes = Math.max(
        1,
        Math.min(120, Math.round(payload.unlockDurationMinutes)),
      );
      config.lock.pendingUnlockAt = null;
      config.lock.unlockedUntil = null;
      activeChallengePassphrase = null;

      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async generatePassphraseChallenge() {
      if (!config.lock.enabled || config.lock.method !== 'passphrase') {
        return { ok: false, error: 'Passphrase lock is not enabled.' };
      }
      const len = Math.max(16, Math.min(64, config.lock.passphraseLength));
      const bytes = new Uint8Array(len);
      crypto.getRandomValues(bytes);
      let phrase = '';
      for (let i = 0; i < len; i += 1) {
        phrase += PASSPHRASE_ALPHABET[bytes[i] % PASSPHRASE_ALPHABET.length];
      }
      activeChallengePassphrase = phrase;
      return { ok: true, data: { passphrase: phrase } };
    },

    async verifyUnlock(payload: { pin?: string; passphrase?: string }): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (!config.lock.enabled) return { ok: true, data: buildSnapshot() };

      if (config.lock.method === 'pin') {
        if (!config.lock.pinHash || !config.lock.pinSalt) {
          return { ok: false, error: 'No PIN configured.' };
        }
        const hashed = await hashPinWeb((payload.pin ?? '').trim(), config.lock.pinSalt);
        if (hashed !== config.lock.pinHash) {
          return { ok: false, error: 'Incorrect PIN code.' };
        }
        config.lock.unlockedUntil = nowMs + config.lock.unlockDurationMinutes * 60 * 1000;
        saveConfig();
        const snap = buildSnapshot();
        emit();
        return { ok: true, data: snap };
      }

      if (config.lock.method === 'passphrase') {
        if (!activeChallengePassphrase) {
          return { ok: false, error: 'Generate a passphrase challenge first.' };
        }
        if ((payload.passphrase ?? '') !== activeChallengePassphrase) {
          return { ok: false, error: 'Passphrase does not match character-for-character.' };
        }
        activeChallengePassphrase = null;
        config.lock.unlockedUntil = nowMs + config.lock.unlockDurationMinutes * 60 * 1000;
        saveConfig();
        const snap = buildSnapshot();
        emit();
        return { ok: true, data: snap };
      }

      return { ok: false, error: 'Wait for the delayed unlock countdown to finish.' };
    },

    async startDelayUnlock(): Promise<ActionResult> {
      const nowMs = Date.now();
      if (!config.lock.enabled || config.lock.method !== 'delay') {
        return { ok: false, error: 'Delayed unlock timer is not enabled.' };
      }
      if (!config.lock.pendingUnlockAt || nowMs >= config.lock.pendingUnlockAt) {
        config.lock.pendingUnlockAt = nowMs + config.lock.delayMinutes * 60 * 1000;
      }
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async restartDelayUnlock(): Promise<ActionResult> {
      const nowMs = Date.now();
      if (
        config.lock.enabled &&
        config.lock.method === 'delay' &&
        config.lock.pendingUnlockAt !== null
      ) {
        config.lock.pendingUnlockAt = nowMs + config.lock.delayMinutes * 60 * 1000;
        saveConfig();
        const snap = buildSnapshot();
        emit();
        return { ok: true, data: snap };
      }
      return { ok: true, data: buildSnapshot() };
    },

    async cancelDelayUnlock(): Promise<ActionResult> {
      config.lock.pendingUnlockAt = null;
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async lockNow(): Promise<ActionResult> {
      if (!config.lock.enabled) return { ok: false, error: 'Settings Lock is not enabled.' };
      config.lock.unlockedUntil = null;
      config.lock.pendingUnlockAt = null;
      activeChallengePassphrase = null;
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async updateSystemConfig(partial: Partial<SystemConfig>): Promise<ActionResult> {
      const nowMs = Date.now();
      reconcileRuntimeState(config, nowMs);
      if (isSettingsCurrentlyLocked(config.lock, nowMs)) {
        return { ok: false, error: 'Settings are locked. Unlock settings before editing system paths.' };
      }
      config.system = { ...config.system, ...partial };
      saveConfig();
      const snap = buildSnapshot();
      emit();
      return { ok: true, data: snap };
    },

    async listRunningProcesses(): Promise<ActionResult<RunningProcess[]>> {
      return {
        ok: false,
        error: 'Live Windows process enumeration via tasklist runs inside the local Electron desktop app.',
      };
    },

    async forceSync(): Promise<ActionResult> {
      return {
        ok: false,
        error: 'OS enforcement syncing runs inside the local Windows Electron app.',
        data: buildSnapshot(),
      };
    },

    async testOverlay(): Promise<ActionResult<null>> {
      return {
        ok: false,
        error: 'Native Windows Blackout Overlay runs inside the local Windows Electron desktop app.',
      };
    },

    async relaunchAsAdmin(): Promise<ActionResult<null>> {
      return {
        ok: false,
        error: 'Windows UAC elevation is only available when running the Electron desktop executable.',
      };
    },

    async detectFirefoxPath() {
      return {
        ok: true,
        data: {
          path: config.system.firefoxInstallPath || DEFAULT_FIREFOX_DIR,
          exists: false,
        },
      };
    },

    onStateChange(callback: (snapshot: AppStateSnapshot) => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  };
}

let cachedBridge: ElectronAPI | null = null;

export function getClientBridge(): ElectronAPI {
  if (typeof window !== 'undefined' && window.electronAPI) {
    return window.electronAPI;
  }
  if (!cachedBridge) {
    cachedBridge = createBrowserLocalAdapter();
  }
  return cachedBridge;
}
