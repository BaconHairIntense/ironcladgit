import type {
  ActiveWindowSnapshot,
  BlockRule,
  EnforcementSummary,
  EvaluatedBlockStatus,
  LimitRuntimeState,
  OverlayAppAction,
  OverlayMatchResult,
  PersistedConfig,
  StoredLockConfig,
  TimeWindow,
} from './types';

export const HOSTS_BEGIN_MARKER = '# BEGIN IRONCLAD MANAGED BLOCKS';
export const HOSTS_END_MARKER = '# END IRONCLAD MANAGED BLOCKS';
export const DEFAULT_WINDOWS_HOSTS_PATH = 'C:\\Windows\\System32\\drivers\\etc\\hosts';
export const DEFAULT_FIREFOX_DIR = 'C:\\Program Files\\Mozilla Firefox';

export const PROTECTED_SYSTEM_PROCESSES = new Set([
  'csrss.exe',
  'dwm.exe',
  'explorer.exe',
  'ironclad.exe',
  'lsass.exe',
  'ntoskrnl.exe',
  'services.exe',
  'smss.exe',
  'svchost.exe',
  'system.exe',
  'wininit.exe',
  'winlogon.exe',
]);

export function getLocalDateKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createEmptyLimitState(nowMs: number = Date.now()): LimitRuntimeState {
  return {
    dateKey: getLocalDateKey(nowMs),
    usedSecondsToday: 0,
    sessionsUsedToday: 0,
    activeSession: null,
    cooldownUntil: null,
  };
}

export function createDefaultConfig(): PersistedConfig {
  return {
    version: 1,
    blocks: [],
    limitStates: {},
    lock: {
      enabled: false,
      method: 'pin',
      pinHash: null,
      pinSalt: null,
      passphraseLength: 32,
      delayMinutes: 15,
      unlockDurationMinutes: 5,
      pendingUnlockAt: null,
      unlockedUntil: null,
    },
    system: {
      enforcementMethod: 'overlay',
      overlayCoverage: 'window',
      overlayAppAction: 'overlay',
      firefoxInstallPath: DEFAULT_FIREFOX_DIR,
      minimizeToTrayOnClose: true,
      launchAtStartup: false,
    },
  };
}

/**
 * Validates and normalizes a website domain (strips protocols, www., paths, and ports).
 * Returns null if invalid or unsafe.
 */
export function normalizeDomain(raw: string): string | null {
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  cleaned = cleaned.replace(/^https?:\/\//i, '');
  cleaned = cleaned.replace(/^\*\.:?\/?\/?/i, '');
  cleaned = cleaned.replace(/^\*\./, '');
  cleaned = cleaned.split('/')[0] ?? '';
  cleaned = cleaned.split('?')[0] ?? '';
  cleaned = cleaned.split('#')[0] ?? '';
  cleaned = cleaned.split(':')[0] ?? '';
  cleaned = cleaned.replace(/^www\./, '');
  cleaned = cleaned.replace(/\.+$/, '');

  if (!cleaned || cleaned.length > 253) return null;
  if (cleaned === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) {
    return null;
  }

  // Must contain at least one dot and valid RFC-1123 hostname labels
  const labels = cleaned.split('.');
  if (labels.length < 2) return null;
  const labelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  for (const label of labels) {
    if (!labelPattern.test(label)) return null;
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || /^\d+$/.test(tld)) return null;

  return cleaned;
}

/**
 * Validates and normalizes a Windows desktop executable name (e.g., "Discord.exe").
 * Rejects path traversal, shell metacharacters, and critical Windows OS binaries.
 */
export function normalizeAppProcess(raw: string): { value: string | null; error?: string } {
  let cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return { value: null, error: 'Enter an executable name.' };

  // Extract basename if a full path was pasted
  const segments = cleaned.split(/[\\/]/);
  cleaned = segments[segments.length - 1]?.trim() ?? '';

  if (!cleaned) return { value: null, error: 'Invalid executable name.' };
  if (!cleaned.toLowerCase().endsWith('.exe')) {
    cleaned = `${cleaned}.exe`;
  }

  if (!/^[a-zA-Z0-9._ -]{1,120}\.exe$/i.test(cleaned)) {
    return {
      value: null,
      error: 'Executable names may only contain letters, numbers, spaces, dots, hyphens, or underscores.',
    };
  }

  if (PROTECTED_SYSTEM_PROCESSES.has(cleaned.toLowerCase())) {
    return {
      value: null,
      error: `${cleaned} is a critical system process and cannot be blocked.`,
    };
  }

  return { value: cleaned };
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number.parseInt(hStr ?? '0', 10);
  const m = Number.parseInt(mStr ?? '0', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return Math.max(0, Math.min(23, h)) * 60 + Math.max(0, Math.min(59, m));
}

export function isTimeWindowActive(window: TimeWindow, nowDate: Date, allowedDays: number[]): boolean {
  const day = nowDate.getDay();
  const prevDay = (day + 6) % 7;
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const startMin = parseTimeToMinutes(window.start);
  const endMin = parseTimeToMinutes(window.end);

  if (startMin === endMin) {
    // Same start & end treats that day as full 24h window
    return allowedDays.includes(day);
  }

  if (startMin < endMin) {
    return allowedDays.includes(day) && nowMinutes >= startMin && nowMinutes < endMin;
  }

  // Overnight window (e.g. 22:00 -> 07:00)
  if (nowMinutes >= startMin) {
    return allowedDays.includes(day);
  }
  if (nowMinutes < endMin) {
    return allowedDays.includes(prevDay);
  }
  return false;
}

export function formatDurationCompact(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatMinutesHuman(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function isSettingsCurrentlyLocked(lock: StoredLockConfig, nowMs: number = Date.now()): boolean {
  if (!lock.enabled) return false;
  if (lock.unlockedUntil !== null && nowMs < lock.unlockedUntil) {
    return false;
  }
  return true;
}

/**
 * Reconciles midnight rollovers, expired limit sessions, and expired delay unlock timers.
 * Returns true if any persisted state changed.
 */
export function reconcileRuntimeState(config: PersistedConfig, nowMs: number = Date.now()): boolean {
  let mutated = false;
  const todayKey = getLocalDateKey(nowMs);

  // Reconcile delayed unlock completion
  if (
    config.lock.enabled &&
    config.lock.method === 'delay' &&
    config.lock.pendingUnlockAt !== null &&
    nowMs >= config.lock.pendingUnlockAt
  ) {
    config.lock.pendingUnlockAt = null;
    config.lock.unlockedUntil = nowMs + config.lock.unlockDurationMinutes * 60 * 1000;
    mutated = true;
  }

  // Clear expired temporary unlock window
  if (config.lock.unlockedUntil !== null && nowMs >= config.lock.unlockedUntil) {
    config.lock.unlockedUntil = null;
    mutated = true;
  }

  // Reconcile each Limit block
  for (const block of config.blocks) {
    if (block.mode !== 'limit') continue;

    let state = config.limitStates[block.id];
    if (!state) {
      state = createEmptyLimitState(nowMs);
      config.limitStates[block.id] = state;
      mutated = true;
    }

    // Complete expired active session before midnight check so exact usage is recorded
    if (state.activeSession && nowMs >= state.activeSession.endsAt) {
      const elapsedSeconds = Math.max(
        1,
        Math.round((state.activeSession.endsAt - state.activeSession.startedAt) / 1000),
      );
      state.usedSecondsToday += elapsedSeconds;
      state.sessionsUsedToday += 1;
      const endedAt = state.activeSession.endsAt;
      state.activeSession = null;

      if (block.limitConfig.spacingEnabled && block.limitConfig.spacingMinutes > 0) {
        const cooldownTarget = endedAt + block.limitConfig.spacingMinutes * 60 * 1000;
        state.cooldownUntil = cooldownTarget > nowMs ? cooldownTarget : null;
      } else {
        state.cooldownUntil = null;
      }
      mutated = true;
    }

    // Clear expired cooldown
    if (state.cooldownUntil !== null && nowMs >= state.cooldownUntil) {
      state.cooldownUntil = null;
      mutated = true;
    }

    // Daily rollover at local midnight
    if (state.dateKey !== todayKey) {
      const existingActive = state.activeSession;
      config.limitStates[block.id] = {
        dateKey: todayKey,
        usedSecondsToday: 0,
        sessionsUsedToday: 0,
        activeSession: existingActive,
        cooldownUntil: state.cooldownUntil && state.cooldownUntil > nowMs ? state.cooldownUntil : null,
      };
      mutated = true;
    }
  }

  // Prune orphaned limitStates for deleted blocks
  const blockIds = new Set(config.blocks.map((b) => b.id));
  for (const key of Object.keys(config.limitStates)) {
    if (!blockIds.has(key)) {
      delete config.limitStates[key];
      mutated = true;
    }
  }

  return mutated;
}

export function evaluateBlockStatus(
  block: BlockRule,
  limitState: LimitRuntimeState | undefined,
  nowMs: number = Date.now(),
): EvaluatedBlockStatus {
  if (!block.enabled) {
    return {
      blockId: block.id,
      isBlockedNow: false,
      stateLabel: 'Disabled',
      detailText: 'Rule is paused',
      canStartSession: false,
      remainingQuotaSeconds: 0,
      remainingSessionsToday: 0,
      activeSessionRemainingSeconds: 0,
      cooldownRemainingSeconds: 0,
    };
  }

  if (block.mode === 'strict') {
    const nowDate = new Date(nowMs);
    const active =
      block.strictConfig.alwaysOn ||
      block.strictConfig.windows.some((win) =>
        isTimeWindowActive(win, nowDate, block.strictConfig.days),
      );

    return {
      blockId: block.id,
      isBlockedNow: active,
      stateLabel: active ? 'Blocked' : 'Scheduled',
      detailText: block.strictConfig.alwaysOn
        ? 'Always enforced (24/7)'
        : active
          ? 'Enforced during active schedule window'
          : 'Outside scheduled block windows',
      canStartSession: false,
      remainingQuotaSeconds: 0,
      remainingSessionsToday: 0,
      activeSessionRemainingSeconds: 0,
      cooldownRemainingSeconds: 0,
    };
  }

  // Limit mode: blocked by default unless an explicit session is actively running
  const todayKey = getLocalDateKey(nowMs);
  const state =
    limitState && limitState.dateKey === todayKey ? limitState : createEmptyLimitState(nowMs);

  const dailyQuotaSec = Math.max(60, block.limitConfig.dailyQuotaMinutes * 60);
  const maxSessions = Math.max(1, block.limitConfig.maxSessionsPerDay);

  if (state.activeSession && nowMs < state.activeSession.endsAt) {
    const elapsedNow = Math.max(0, Math.floor((nowMs - state.activeSession.startedAt) / 1000));
    const sessionRemaining = Math.max(0, Math.ceil((state.activeSession.endsAt - nowMs) / 1000));
    const remainingQuota = Math.max(0, dailyQuotaSec - (state.usedSecondsToday + elapsedNow));
    const remainingSessions = Math.max(0, maxSessions - (state.sessionsUsedToday + 1));

    return {
      blockId: block.id,
      isBlockedNow: false,
      stateLabel: 'Session Active',
      detailText: `Unblocked for ${formatDurationCompact(sessionRemaining)}`,
      canStartSession: false,
      remainingQuotaSeconds: remainingQuota,
      remainingSessionsToday: remainingSessions,
      activeSessionRemainingSeconds: sessionRemaining,
      cooldownRemainingSeconds: 0,
    };
  }

  const remainingQuota = Math.max(0, dailyQuotaSec - state.usedSecondsToday);
  const remainingSessions = Math.max(0, maxSessions - state.sessionsUsedToday);

  if (remainingQuota <= 0 || remainingSessions <= 0) {
    return {
      blockId: block.id,
      isBlockedNow: true,
      stateLabel: 'Quota Exhausted',
      detailText: 'Daily limit reached · resets at midnight',
      canStartSession: false,
      remainingQuotaSeconds: remainingQuota,
      remainingSessionsToday: remainingSessions,
      activeSessionRemainingSeconds: 0,
      cooldownRemainingSeconds: 0,
    };
  }

  if (state.cooldownUntil !== null && nowMs < state.cooldownUntil) {
    const cooldownRem = Math.max(0, Math.ceil((state.cooldownUntil - nowMs) / 1000));
    return {
      blockId: block.id,
      isBlockedNow: true,
      stateLabel: 'Cooldown',
      detailText: `Spacing active · next session in ${formatDurationCompact(cooldownRem)}`,
      canStartSession: false,
      remainingQuotaSeconds: remainingQuota,
      remainingSessionsToday: remainingSessions,
      activeSessionRemainingSeconds: 0,
      cooldownRemainingSeconds: cooldownRem,
    };
  }

  return {
    blockId: block.id,
    isBlockedNow: true,
    stateLabel: 'Blocked',
    detailText: 'Blocked until you start a timed session',
    canStartSession: true,
    remainingQuotaSeconds: remainingQuota,
    remainingSessionsToday: remainingSessions,
    activeSessionRemainingSeconds: 0,
    cooldownRemainingSeconds: 0,
  };
}

export function evaluateEnforcement(
  blocks: BlockRule[],
  limitStates: Record<string, LimitRuntimeState>,
  nowMs: number = Date.now(),
): EnforcementSummary {
  const domainSet = new Set<string>();
  const appSet = new Set<string>();
  const blockStatuses: Record<string, EvaluatedBlockStatus> = {};
  let activeBlockCount = 0;
  let activeSessionCount = 0;

  for (const block of blocks) {
    const status = evaluateBlockStatus(block, limitStates[block.id], nowMs);
    blockStatuses[block.id] = status;

    if (status.stateLabel === 'Session Active') {
      activeSessionCount += 1;
    }

    if (status.isBlockedNow) {
      activeBlockCount += 1;
      for (const site of block.websites) {
        const norm = normalizeDomain(site);
        if (norm) domainSet.add(norm);
      }
      for (const app of block.apps) {
        const res = normalizeAppProcess(app);
        if (res.value) appSet.add(res.value);
      }
    }
  }

  return {
    activeBlockedDomains: Array.from(domainSet).sort(),
    activeBlockedApps: Array.from(appSet).sort((a, b) => a.localeCompare(b)),
    activeBlockCount,
    activeSessionCount,
    blockStatuses,
  };
}

/**
 * Generates the exact Windows hosts managed block section.
 */
export function buildHostsManagedSection(domains: string[]): string {
  const unique = Array.from(
    new Set(domains.map((d) => normalizeDomain(d)).filter((d): d is string => Boolean(d))),
  ).sort();

  if (unique.length === 0) {
    return '';
  }

  const lines: string[] = [
    HOSTS_BEGIN_MARKER,
    '# Managed automatically by Ironclad. Do not edit between these markers.',
  ];

  for (const domain of unique) {
    lines.push(`0.0.0.0 ${domain}`);
    lines.push(`0.0.0.0 www.${domain}`);
    lines.push(`::1 ${domain}`);
    lines.push(`::1 www.${domain}`);
  }

  lines.push(HOSTS_END_MARKER);
  return lines.join('\r\n');
}

/**
 * Safely merges Ironclad's managed section into an existing Windows hosts file,
 * leaving all user/OS entries outside the markers completely intact.
 */
export function mergeHostsFileContent(existingContent: string, domains: string[]): string {
  const managedSection = buildHostsManagedSection(domains);
  const escapedBegin = HOSTS_BEGIN_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedEnd = HOSTS_END_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blockRegex = new RegExp(`(?:\\r?\\n)*${escapedBegin}[\\s\\S]*?${escapedEnd}(?:\\r?\\n)*`, 'g');

  const stripped = existingContent.replace(blockRegex, '\r\n').trimEnd();

  if (!managedSection) {
    return stripped ? `${stripped}\r\n` : '';
  }

  if (!stripped) {
    return `${managedSection}\r\n`;
  }

  return `${stripped}\r\n\r\n${managedSection}\r\n`;
}

/**
 * Generates the Mozilla Firefox Enterprise Policies (distribution/policies.json) payload.
 * Uses WebsiteFilter + disables DNS-over-HTTPS while blocks are active so Firefox
 * cannot bypass local OS DNS blocking. Preserves unrelated existing enterprise policies.
 */
export function buildFirefoxPoliciesPayload(
  existingJson: Record<string, unknown> | null,
  domains: string[],
): Record<string, unknown> {
  const unique = Array.from(
    new Set(domains.map((d) => normalizeDomain(d)).filter((d): d is string => Boolean(d))),
  ).sort();

  const existingPolicies =
    existingJson && typeof existingJson.policies === 'object' && existingJson.policies !== null
      ? { ...(existingJson.policies as Record<string, unknown>) }
      : {};

  if (unique.length === 0) {
    delete existingPolicies.WebsiteFilter;
    delete existingPolicies.DNSOverHTTPS;
    return { policies: existingPolicies };
  }

  const blockPatterns: string[] = [];
  for (const domain of unique) {
    blockPatterns.push(`*://${domain}/*`);
    blockPatterns.push(`*://*.${domain}/*`);
  }

  existingPolicies.DNSOverHTTPS = {
    Enabled: false,
    Locked: true,
  };

  existingPolicies.WebsiteFilter = {
    Block: blockPatterns,
  };

  return { policies: existingPolicies };
}

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatScheduleSummary(block: BlockRule): string {
  if (block.mode === 'limit') {
    const parts = [
      `${formatMinutesHuman(block.limitConfig.dailyQuotaMinutes)}/day`,
      `${formatMinutesHuman(block.limitConfig.sessionDurationMinutes)} sessions`,
      `max ${block.limitConfig.maxSessionsPerDay}/day`,
    ];
    if (block.limitConfig.spacingEnabled && block.limitConfig.spacingMinutes > 0) {
      parts.push(`${formatMinutesHuman(block.limitConfig.spacingMinutes)} spacing`);
    }
    return parts.join(' · ');
  }

  if (block.strictConfig.alwaysOn) {
    return 'Always on · Every day 00:00–24:00';
  }

  const days = block.strictConfig.days;
  let dayLabel = 'No days';
  if (days.length === 7) {
    dayLabel = 'Every day';
  } else if (days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d))) {
    dayLabel = 'Weekdays';
  } else if (days.length === 2 && days.includes(0) && days.includes(6)) {
    dayLabel = 'Weekends';
  } else if (days.length > 0) {
    dayLabel = days
      .slice()
      .sort((a, b) => a - b)
      .map((d) => DAY_LABELS[d])
      .join(', ');
  }

  const winText =
    block.strictConfig.windows.length === 0
      ? 'No time windows'
      : block.strictConfig.windows.map((w) => `${w.start}–${w.end}`).join(', ');

  return `${dayLabel} · ${winText}`;
}

/**
 * Extracts a normalized hostname from a browser address bar string
 * (handles values with or without https://, paths, query strings, or ports).
 */
export function extractHostFromBrowserUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(about:|chrome:|edge:|moz-extension:|file:|view-source:)/i.test(trimmed)) {
    return null;
  }
  // Ignore search bar sentences containing spaces
  if (/\s/.test(trimmed)) {
    return null;
  }
  return normalizeDomain(trimmed);
}

/**
 * Checks if a browser hostname matches a blocked root domain (exact or subdomain).
 */
export function domainMatchesBlocked(currentHost: string, blockedDomain: string): boolean {
  const normCurrent = normalizeDomain(currentHost);
  const normBlocked = normalizeDomain(blockedDomain);
  if (!normCurrent || !normBlocked) return false;
  return normCurrent === normBlocked || normCurrent.endsWith(`.${normBlocked}`);
}

/**
 * Conservative title-only fallback used ONLY when UI Automation could not read
 * the browser address bar string (e.g., transient focus transition).
 */
function windowTitleMatchesDomain(title: string, blockedDomain: string): boolean {
  const lowerTitle = title.toLowerCase();
  const norm = normalizeDomain(blockedDomain);
  if (!norm) return false;

  if (lowerTitle.includes(norm)) return true;

  const baseName = norm.split('.')[0] ?? '';
  // Require at least 4 chars for brand-name word boundary matching to avoid false positives (e.g. x.com)
  if (baseName.length >= 4) {
    const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordRe = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (wordRe.test(lowerTitle)) return true;
  }

  return false;
}

/**
 * Evaluates a live foreground Windows window snapshot against all currently active blocks.
 * Returns the first matching block rule metadata for the Blackout Overlay, or null if allowed.
 */
export function matchActiveWindowAgainstBlocks(
  win: ActiveWindowSnapshot | null,
  blocks: BlockRule[],
  blockStatuses: Record<string, EvaluatedBlockStatus>,
  overlayAppAction: OverlayAppAction,
): OverlayMatchResult | null {
  if (!win || win.isMinimized) return null;

  const procLower = win.processName.toLowerCase();
  const browserHost = win.isBrowser ? extractHostFromBrowserUrl(win.url) : null;

  for (const block of blocks) {
    const status = blockStatuses[block.id];
    if (!status || !status.isBlockedNow) continue;

    // 1. Check browser website match (primary: exact UIA address bar host; fallback: window title if URL empty)
    if (win.isBrowser && block.websites.length > 0) {
      for (const site of block.websites) {
        const matched = browserHost
          ? domainMatchesBlocked(browserHost, site)
          : !win.url.trim() && windowTitleMatchesDomain(win.title, site);

        if (matched) {
          return {
            blockId: block.id,
            blockName: block.name,
            blockMode: block.mode,
            matchedTarget: site,
            targetType: 'website',
            stateLabel: status.stateLabel,
            detailText: status.detailText,
            canStartSession: status.canStartSession,
            sessionDurationMinutes: block.limitConfig.sessionDurationMinutes,
            cooldownRemainingSeconds: status.cooldownRemainingSeconds,
          };
        }
      }
    }

    // 2. Check Windows desktop executable match (when overlay covers blocked apps)
    if (overlayAppAction === 'overlay' && block.apps.length > 0) {
      for (const appExe of block.apps) {
        if (appExe.toLowerCase() === procLower) {
          return {
            blockId: block.id,
            blockName: block.name,
            blockMode: block.mode,
            matchedTarget: appExe,
            targetType: 'app',
            stateLabel: status.stateLabel,
            detailText: status.detailText,
            canStartSession: status.canStartSession,
            sessionDurationMinutes: block.limitConfig.sessionDurationMinutes,
            cooldownRemainingSeconds: status.cooldownRemainingSeconds,
          };
        }
      }
    }
  }

  return null;
}
