import { autoUpdater } from 'electron-updater';
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Tray } from 'electron';
import path from 'node:path';
import {
  evaluateEnforcement,
  matchActiveWindowAgainstBlocks,
} from '../shared/engine';
import type {
  ActionResult,
  ActiveWindowSnapshot,
  AppStateSnapshot,
  BlockRule,
  LockUpdatePayload,
  OverlayWatcherState,
  RuntimeStatus,
  SystemConfig,
  TerminatedProcessEvent,
} from '../shared/types';
import { WindowsEnforcer } from './enforcer';
import { WindowsOverlayWatcher } from './overlayWatcher';
import { BlackoutOverlayManager } from './overlayWindow';
import { LocalConfigStore } from './store';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let store: LocalConfigStore;
let enforcer: WindowsEnforcer;
let overlayWatcher: WindowsOverlayWatcher;
let overlayManager: BlackoutOverlayManager;
let daemonTimer: NodeJS.Timeout | null = null;
let enforcementInFlight = false;

let runtimeStatus: RuntimeStatus = {
  isElectron: true,
  platform: process.platform,
  isAdmin: false,
  hostsPath: '',
  firefoxPolicyPath: '',
  firefoxDetected: false,
  configFilePath: '',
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
};

function createTrayIcon(): Electron.NativeImage {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="6" fill="#171B21"/>
    <path d="M16 4L6 8.5V15.5C6 21.8 10.2 27.3 16 29C21.8 27.3 26 21.8 26 15.5V8.5L16 4Z" fill="none" stroke="#F59E0B" stroke-width="2.5"/>
    <rect x="13" y="13" width="6" height="6" rx="1" fill="#F59E0B"/>
  </svg>`;
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  return nativeImage.createFromDataURL(dataUrl).resize({ width: 16, height: 16 });
}

function buildSnapshot(): AppStateSnapshot {
  const cfg = store.getConfig();
  return {
    blocks: cfg.blocks,
    limitStates: cfg.limitStates,
    lock: store.getPublicLockState(Date.now()),
    system: cfg.system,
    runtime: runtimeStatus,
  };
}

function broadcastState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('ironclad:state-changed', buildSnapshot());
}

function syncOverlayWatcherLifecycle(): void {
  if (!store || !overlayWatcher || !overlayManager) return;
  const method = store.getConfig().system.enforcementMethod;
  const shouldWatch = method === 'overlay' || method === 'both';

  if (shouldWatch) {
    overlayWatcher.ensureStarted();
  } else {
    if (overlayWatcher.getState() !== 'stopped') {
      overlayWatcher.stop();
    }
    overlayManager.hide();
  }
}

function evaluateOverlayForWindow(activeWin: ActiveWindowSnapshot | null): void {
  if (!store || !overlayManager) return;

  const cfg = store.getConfig();
  const method = cfg.system.enforcementMethod;
  const shouldOverlay = method === 'overlay' || method === 'both';

  if (!shouldOverlay) {
    overlayManager.hide();
  } else if (!overlayManager.isPreviewActive()) {
    const nowMs = Date.now();
    const summary = evaluateEnforcement(cfg.blocks, cfg.limitStates, nowMs);
    const match = matchActiveWindowAgainstBlocks(
      activeWin,
      cfg.blocks,
      summary.blockStatuses,
      cfg.system.overlayAppAction,
    );

    if (match && activeWin) {
      overlayManager.showForMatch(match, activeWin, cfg.system.overlayCoverage);
    } else {
      overlayManager.hide();
    }
  }

  const nextVisible = overlayManager.isVisible();
  const nextTarget = overlayManager.getMatchedTarget();
  const nextBlock = overlayManager.getMatchedBlockName();
  const nextWatcherActive = overlayWatcher.isActive();
  const nextWatcherState = overlayWatcher.getState();
  const nextWatcherError = overlayWatcher.getLastError();
  const nextLastDetected = overlayWatcher.getLastDetectedLabel();

  const changed =
    runtimeStatus.overlayCurrentlyVisible !== nextVisible ||
    runtimeStatus.overlayMatchedTarget !== nextTarget ||
    runtimeStatus.overlayMatchedBlockName !== nextBlock ||
    runtimeStatus.overlayWatcherActive !== nextWatcherActive ||
    runtimeStatus.overlayWatcherState !== nextWatcherState ||
    runtimeStatus.overlayWatcherError !== nextWatcherError ||
    runtimeStatus.overlayLastDetected !== nextLastDetected;

  if (changed) {
    runtimeStatus = {
      ...runtimeStatus,
      overlayWatcherActive: nextWatcherActive,
      overlayWatcherState: nextWatcherState,
      overlayWatcherError: nextWatcherError,
      overlayLastDetected: nextLastDetected,
      overlayCurrentlyVisible: nextVisible,
      overlayMatchedTarget: nextTarget,
      overlayMatchedBlockName: nextBlock,
    };
    broadcastState();
  }
}

function updateTrayMenu(): void {
  if (!tray) return;
  const cfg = store.getConfig();
  const summary = evaluateEnforcement(cfg.blocks, cfg.limitStates, Date.now());
  const locked = store.isLocked(Date.now());
  const modeLabel =
    cfg.system.enforcementMethod === 'overlay'
      ? 'Blackout Overlay'
      : cfg.system.enforcementMethod === 'both'
        ? 'Overlay + System'
        : 'System Policy';

  tray.setToolTip(
    `Ironclad (${modeLabel}) — ${summary.activeBlockCount} active block${summary.activeBlockCount === 1 ? '' : 's'}`,
  );

  const menu = Menu.buildFromTemplate([
    {
      label: `Mode: ${modeLabel} · ${summary.activeBlockCount} active`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Open Ironclad',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: locked ? 'Quit (Unlock Settings First)' : 'Quit Ironclad',
      enabled: !locked,
      click: () => {
        if (!store.isLocked(Date.now())) {
          isQuitting = true;
          app.quit();
        }
      },
    },
  ]);

  tray.setContextMenu(menu);
}

async function runEnforcementCycle(forceFileWrite: boolean = false): Promise<void> {
  if (enforcementInFlight) return;
  enforcementInFlight = true;

  try {
    const nowMs = Date.now();
    // If a delayed unlock countdown is running and Ironclad is not focused, keep restarting it
    // so tabbing out prevents the timer from ticking down in the background.
    let delayRestarted = false;
    if (
      store.hasPendingDelayUnlock() &&
      (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || !mainWindow.isFocused())
    ) {
      const res = store.restartDelayUnlock();
      delayRestarted = res.restarted;
    }
    const stateMutated = store.reconcile(nowMs) || delayRestarted;
    const cfg = store.getConfig();
    const summary = evaluateEnforcement(cfg.blocks, cfg.limitStates, nowMs);

    syncOverlayWatcherLifecycle();
    evaluateOverlayForWindow(overlayWatcher.getLastWindow());

    const report = await enforcer.syncEnforcement(
      summary.activeBlockedDomains,
      summary.activeBlockedApps,
      cfg.system.firefoxInstallPath,
      {
        enforcementMethod: cfg.system.enforcementMethod,
        overlayAppAction: cfg.system.overlayAppAction,
        forceFileWrite,
      },
    );

    const mergedTerminations: TerminatedProcessEvent[] = [
      ...report.terminated,
      ...runtimeStatus.lastTerminatedProcesses,
    ].slice(0, 12);

    const errorChanged = runtimeStatus.lastError !== report.error;
    const adminChanged = runtimeStatus.isAdmin !== report.isAdmin;
    const staleChanged =
      runtimeStatus.systemFilesHaveIroncladBlocks !== report.systemFilesHaveIroncladBlocks;

    runtimeStatus = {
      isElectron: true,
      platform: process.platform,
      isAdmin: report.isAdmin,
      hostsPath: report.hostsPath,
      firefoxPolicyPath: report.firefoxPolicyPath,
      firefoxDetected: report.firefoxDetected,
      configFilePath: store.filePath,
      lastSyncAt: Date.now(),
      lastError: report.error,
      lastTerminatedProcesses: mergedTerminations,
      overlayWatcherActive: overlayWatcher.isActive(),
      overlayWatcherState: overlayWatcher.getState(),
      overlayWatcherError: overlayWatcher.getLastError(),
      overlayLastDetected: overlayWatcher.getLastDetectedLabel(),
      overlayCurrentlyVisible: overlayManager.isVisible(),
      overlayMatchedTarget: overlayManager.getMatchedTarget(),
      overlayMatchedBlockName: overlayManager.getMatchedBlockName(),
      systemFilesHaveIroncladBlocks: report.systemFilesHaveIroncladBlocks,
    };

    updateTrayMenu();

    if (
      stateMutated ||
      forceFileWrite ||
      report.terminated.length > 0 ||
      errorChanged ||
      adminChanged ||
      staleChanged
    ) {
      broadcastState();
    }
  } finally {
    enforcementInFlight = false;
  }
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0D0F12',
    title: 'Ironclad — Windows Productivity Blocker',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  const handleWindowUnfocused = () => {
    const res = store.restartDelayUnlock();
    if (res.restarted) {
      broadcastState();
    }
  };

  mainWindow.on('blur', handleWindowUnfocused);
  mainWindow.on('minimize', handleWindowUnfocused);
  mainWindow.on('hide', handleWindowUnfocused);

  mainWindow.on('close', (event) => {
    handleWindowUnfocused();
    const cfg = store.getConfig();
    if (!isQuitting && cfg.system.minimizeToTrayOnClose) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('ironclad:get-state', async (): Promise<AppStateSnapshot> => {
    store.reconcile(Date.now());
    return buildSnapshot();
  });

  ipcMain.handle(
    'ironclad:save-block',
    async (
      _event,
      block: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    ): Promise<ActionResult> => {
      const res = store.saveBlock(block);
      if (!res.ok) return { ok: false, error: res.error };
      await runEnforcementCycle(true);
      return { ok: true, data: buildSnapshot() };
    },
  );

  ipcMain.handle('ironclad:delete-block', async (_event, blockId: string): Promise<ActionResult> => {
    const res = store.deleteBlock(blockId);
    if (!res.ok) return { ok: false, error: res.error };
    await runEnforcementCycle(true);
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle(
    'ironclad:toggle-block',
    async (_event, blockId: string, enabled: boolean): Promise<ActionResult> => {
      const res = store.toggleBlock(blockId, enabled);
      if (!res.ok) return { ok: false, error: res.error };
      await runEnforcementCycle(true);
      return { ok: true, data: buildSnapshot() };
    },
  );

  ipcMain.handle('ironclad:start-session', async (_event, blockId: string): Promise<ActionResult> => {
    const res = store.startSession(blockId);
    if (!res.ok) return { ok: false, error: res.error };
    // Instantly re-evaluate overlay so the blackout disappears with zero latency
    evaluateOverlayForWindow(overlayWatcher.getLastWindow());
    await runEnforcementCycle(true);
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle('ironclad:stop-session', async (_event, blockId: string): Promise<ActionResult> => {
    const res = store.stopSession(blockId);
    if (!res.ok) return { ok: false, error: res.error };
    evaluateOverlayForWindow(overlayWatcher.getLastWindow());
    await runEnforcementCycle(true);
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle(
    'ironclad:update-lock',
    async (_event, payload: LockUpdatePayload): Promise<ActionResult> => {
      const res = store.updateLockConfig(payload);
      if (!res.ok) return { ok: false, error: res.error };
      updateTrayMenu();
      broadcastState();
      return { ok: true, data: buildSnapshot() };
    },
  );

  ipcMain.handle('ironclad:generate-passphrase', async () => {
    const res = store.generatePassphraseChallenge();
    if (!res.ok || !res.passphrase) return { ok: false, error: res.error };
    return { ok: true, data: { passphrase: res.passphrase } };
  });

  ipcMain.handle(
    'ironclad:verify-unlock',
    async (_event, payload: { pin?: string; passphrase?: string }): Promise<ActionResult> => {
      const res = store.verifyUnlock(payload);
      if (!res.ok) return { ok: false, error: res.error };
      updateTrayMenu();
      broadcastState();
      return { ok: true, data: buildSnapshot() };
    },
  );

  ipcMain.handle('ironclad:start-delay-unlock', async (): Promise<ActionResult> => {
    const res = store.startDelayUnlock();
    if (!res.ok) return { ok: false, error: res.error };
    broadcastState();
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle('ironclad:restart-delay-unlock', async (): Promise<ActionResult> => {
    const res = store.restartDelayUnlock();
    if (res.restarted) {
      broadcastState();
    }
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle('ironclad:cancel-delay-unlock', async (): Promise<ActionResult> => {
    const res = store.cancelDelayUnlock();
    if (!res.ok) return { ok: false, error: res.error };
    broadcastState();
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle('ironclad:lock-now', async (): Promise<ActionResult> => {
    const res = store.lockNow();
    if (!res.ok) return { ok: false, error: res.error };
    updateTrayMenu();
    broadcastState();
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle(
    'ironclad:update-system',
    async (_event, partial: Partial<SystemConfig>): Promise<ActionResult> => {
      const res = store.updateSystemConfig(partial);
      if (!res.ok) return { ok: false, error: res.error };

      if (typeof partial.launchAtStartup === 'boolean' && process.platform === 'win32') {
        app.setLoginItemSettings({ openAtLogin: partial.launchAtStartup });
      }

      syncOverlayWatcherLifecycle();
      evaluateOverlayForWindow(overlayWatcher.getLastWindow());
      await runEnforcementCycle(true);
      return { ok: true, data: buildSnapshot() };
    },
  );

  ipcMain.handle('ironclad:list-processes', async () => {
    try {
      const list = await enforcer.listRunningProcesses();
      return { ok: true, data: list };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to enumerate Windows processes.',
      };
    }
  });

  ipcMain.handle('ironclad:force-sync', async (): Promise<ActionResult> => {
    const method = store.getConfig().system.enforcementMethod;
    if ((method === 'overlay' || method === 'both') && !overlayWatcher.isActive()) {
      overlayWatcher.restart();
    }
    await runEnforcementCycle(true);
    return { ok: true, data: buildSnapshot() };
  });

  ipcMain.handle('ironclad:test-overlay', async (): Promise<ActionResult<null>> => {
    const cfg = store.getConfig();
    overlayManager.showTestPreview(cfg.system.overlayCoverage, 5);
    return { ok: true, data: null };
  });

  ipcMain.handle('ironclad:relaunch-admin', async (): Promise<ActionResult<null>> => {
    const res = await enforcer.relaunchAsAdministrator();
    if (res.ok) {
      isQuitting = true;
      setTimeout(() => app.quit(), 400);
      return { ok: true, data: null };
    }
    return { ok: false, error: res.error };
  });

  ipcMain.handle('ironclad:detect-firefox', async () => {
    const cfg = store.getConfig();
    const detected = enforcer.detectFirefoxDirectory(cfg.system.firefoxInstallPath);
    return { ok: true, data: { path: detected.dir, exists: detected.exists } };
  });

  // Overlay window actions
  ipcMain.handle('ironclad:overlay-start-session', async (_event, blockId: string) => {
    const res = store.startSession(blockId);
    if (res.ok) {
      overlayManager.hide();
      await runEnforcementCycle(true);
      broadcastState();
    }
    return res;
  });

  ipcMain.handle('ironclad:overlay-open-main', async () => {
    overlayManager.hide();
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  ipcMain.handle('ironclad:overlay-dismiss-preview', async () => {
    overlayManager.dismissPreview();
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
  if (app.isPackaged) {
  autoUpdater.checkForUpdatesAndNotify();
}
    store = new LocalConfigStore(app.getPath('userData'));
    enforcer = new WindowsEnforcer();
    overlayWatcher = new WindowsOverlayWatcher(app.getPath('userData'));
    overlayManager = new BlackoutOverlayManager();

    overlayWatcher.on('window', (win: ActiveWindowSnapshot | null) => {
      evaluateOverlayForWindow(win);
    });

    overlayWatcher.on(
      'status',
      (active: boolean, state: OverlayWatcherState, errorMsg: string | null) => {
        runtimeStatus = {
          ...runtimeStatus,
          overlayWatcherActive: active,
          overlayWatcherState: state,
          overlayWatcherError: errorMsg,
        };
        broadcastState();
      },
    );

    runtimeStatus.configFilePath = store.filePath;
    runtimeStatus.hostsPath = enforcer.getHostsPath();

    registerIpcHandlers();
    createMainWindow();

    tray = new Tray(createTrayIcon());
    tray.on('double-click', () => {
      mainWindow?.show();
      mainWindow?.focus();
    });

    syncOverlayWatcherLifecycle();
    await runEnforcementCycle(true);

    daemonTimer = setInterval(() => {
      void runEnforcementCycle(false);
    }, 1500);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (daemonTimer) {
      clearInterval(daemonTimer);
      daemonTimer = null;
    }
    overlayWatcher?.stop();
    overlayManager?.destroy();
  });

  app.on('window-all-closed', () => {
    if (!store?.getConfig().system.minimizeToTrayOnClose) {
      app.quit();
    }
  });
}
