export type BlockMode = 'strict' | 'limit';

export interface TimeWindow {
  id: string;
  start: string; // "HH:mm" 24-hour format
  end: string;   // "HH:mm" 24-hour format
}

export interface StrictConfig {
  alwaysOn: boolean;
  days: number[]; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  windows: TimeWindow[];
}

export interface LimitConfig {
  dailyQuotaMinutes: number;
  sessionDurationMinutes: number;
  maxSessionsPerDay: number;
  spacingEnabled: boolean;
  spacingMinutes: number;
}

export interface BlockRule {
  id: string;
  name: string;
  enabled: boolean;
  mode: BlockMode;
  websites: string[]; // normalized root domains, e.g., "youtube.com"
  apps: string[];     // normalized Windows executables, e.g., "Discord.exe"
  strictConfig: StrictConfig;
  limitConfig: LimitConfig;
  createdAt: number;
  updatedAt: number;
}

export interface ActiveSession {
  startedAt: number;
  endsAt: number;
}

export interface LimitRuntimeState {
  dateKey: string; // YYYY-MM-DD local date
  usedSecondsToday: number;
  sessionsUsedToday: number;
  activeSession: ActiveSession | null;
  cooldownUntil: number | null;
}

export type LockMethod = 'pin' | 'passphrase' | 'delay';

export interface StoredLockConfig {
  enabled: boolean;
  method: LockMethod;
  pinHash: string | null;
  pinSalt: string | null;
  passphraseLength: number;
  delayMinutes: number;
  unlockDurationMinutes: number;
  pendingUnlockAt: number | null;
  unlockedUntil: number | null;
}

export interface PublicLockState {
  enabled: boolean;
  method: LockMethod;
  hasPinConfigured: boolean;
  passphraseLength: number;
  delayMinutes: number;
  unlockDurationMinutes: number;
  pendingUnlockAt: number | null;
  unlockedUntil: number | null;
  isLocked: boolean;
}

export type EnforcementMethod = 'overlay' | 'system' | 'both';
export type OverlayCoverage = 'window' | 'fullscreen';
export type OverlayAppAction = 'overlay' | 'taskkill';

export interface SystemConfig {
  enforcementMethod: EnforcementMethod;
  overlayCoverage: OverlayCoverage;
  overlayAppAction: OverlayAppAction;
  firefoxInstallPath: string;
  minimizeToTrayOnClose: boolean;
  launchAtStartup: boolean;
}

export interface PersistedConfig {
  version: 1;
  blocks: BlockRule[];
  limitStates: Record<string, LimitRuntimeState>;
  lock: StoredLockConfig;
  system: SystemConfig;
}

export interface TerminatedProcessEvent {
  name: string;
  at: number;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ActiveWindowSnapshot {
  hwnd: string;
  pid: number;
  processName: string;
  title: string;
  url: string;
  isBrowser: boolean;
  isMinimized: boolean;
  bounds: WindowBounds;
}

export interface OverlayMatchResult {
  blockId: string;
  blockName: string;
  blockMode: BlockMode;
  matchedTarget: string;
  targetType: 'website' | 'app';
  stateLabel: BlockStateLabel;
  detailText: string;
  canStartSession: boolean;
  sessionDurationMinutes: number;
  cooldownRemainingSeconds: number;
}

export type OverlayWatcherState =
  | 'stopped'
  | 'spawning'
  | 'loading_uia'
  | 'compiling_win32'
  | 'running'
  | 'failed';

export interface RuntimeStatus {
  isElectron: boolean;
  platform: string;
  isAdmin: boolean;
  hostsPath: string;
  firefoxPolicyPath: string;
  firefoxDetected: boolean;
  configFilePath: string;
  lastSyncAt: number | null;
  lastError: string | null;
  lastTerminatedProcesses: TerminatedProcessEvent[];
  overlayWatcherActive: boolean;
  overlayWatcherState: OverlayWatcherState;
  overlayWatcherError: string | null;
  overlayLastDetected: string | null;
  overlayCurrentlyVisible: boolean;
  overlayMatchedTarget: string | null;
  overlayMatchedBlockName: string | null;
  systemFilesHaveIroncladBlocks: boolean;
}

export interface RunningProcess {
  name: string;
  instanceCount: number;
  memoryKb: number;
}

export type BlockStateLabel =
  | 'Blocked'
  | 'Scheduled'
  | 'Session Active'
  | 'Cooldown'
  | 'Quota Exhausted'
  | 'Disabled';

export interface EvaluatedBlockStatus {
  blockId: string;
  isBlockedNow: boolean;
  stateLabel: BlockStateLabel;
  detailText: string;
  canStartSession: boolean;
  remainingQuotaSeconds: number;
  remainingSessionsToday: number;
  activeSessionRemainingSeconds: number;
  cooldownRemainingSeconds: number;
}

export interface EnforcementSummary {
  activeBlockedDomains: string[];
  activeBlockedApps: string[];
  activeBlockCount: number;
  activeSessionCount: number;
  blockStatuses: Record<string, EvaluatedBlockStatus>;
}

export interface AppStateSnapshot {
  blocks: BlockRule[];
  limitStates: Record<string, LimitRuntimeState>;
  lock: PublicLockState;
  system: SystemConfig;
  runtime: RuntimeStatus;
}

export interface LockUpdatePayload {
  enabled: boolean;
  method: LockMethod;
  newPin?: string;
  passphraseLength: number;
  delayMinutes: number;
  unlockDurationMinutes: number;
}

export interface ActionResult<T = AppStateSnapshot> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface ElectronAPI {
  getState: () => Promise<AppStateSnapshot>;
  saveBlock: (block: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => Promise<ActionResult>;
  deleteBlock: (blockId: string) => Promise<ActionResult>;
  toggleBlock: (blockId: string, enabled: boolean) => Promise<ActionResult>;
  startSession: (blockId: string) => Promise<ActionResult>;
  stopSession: (blockId: string) => Promise<ActionResult>;
  updateLockConfig: (payload: LockUpdatePayload) => Promise<ActionResult>;
  generatePassphraseChallenge: () => Promise<ActionResult<{ passphrase: string }>>;
  verifyUnlock: (payload: { pin?: string; passphrase?: string }) => Promise<ActionResult>;
  startDelayUnlock: () => Promise<ActionResult>;
  restartDelayUnlock: () => Promise<ActionResult>;
  cancelDelayUnlock: () => Promise<ActionResult>;
  lockNow: () => Promise<ActionResult>;
  updateSystemConfig: (partial: Partial<SystemConfig>) => Promise<ActionResult>;
  listRunningProcesses: () => Promise<ActionResult<RunningProcess[]>>;
  forceSync: () => Promise<ActionResult>;
  testOverlay: () => Promise<ActionResult<null>>;
  relaunchAsAdmin: () => Promise<ActionResult<null>>;
  detectFirefoxPath: () => Promise<ActionResult<{ path: string | null; exists: boolean }>>;
  onStateChange: (callback: (snapshot: AppStateSnapshot) => void) => () => void;
}
