import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import type {
  ActiveWindowSnapshot,
  OverlayCoverage,
  OverlayMatchResult,
} from '../shared/types';
import type { OverlayRenderPayload } from './overlayPreload';
import { OVERLAY_WINDOW_TITLE } from './overlayWatcher';

const OVERLAY_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${OVERLAY_WINDOW_TITLE}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: #08090B;
      color: #F1F3F5;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      user-select: none;
    }
    .panel {
      width: min(460px, 90vw);
      background: #12151A;
      border: 1px solid #262C36;
      border-radius: 8px;
      padding: 28px 28px 24px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 20px;
    }
    .mark {
      width: 22px;
      height: 22px;
      border-radius: 4px;
      background: #1E232B;
      border: 1px solid #343C49;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .mark-inner {
      width: 8px;
      height: 8px;
      border-radius: 1.5px;
      background: #F59E0B;
    }
    .brand-name {
      font-size: 13px;
      font-weight: 600;
      color: #8E98A8;
      letter-spacing: 0.02em;
    }
    .target {
      font-family: Consolas, "Cascadia Mono", monospace;
      font-size: 22px;
      font-weight: 600;
      color: #F1F3F5;
      word-break: break-word;
      margin-bottom: 8px;
    }
    .meta {
      font-size: 13px;
      color: #8E98A8;
      line-height: 1.5;
      margin-bottom: 22px;
    }
    .meta strong {
      color: #CBD2DC;
      font-weight: 600;
    }
    .status {
      color: #EF4444;
      font-weight: 600;
    }
    .status.cooldown {
      color: #F59E0B;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    button {
      cursor: pointer;
      border-radius: 6px;
      padding: 10px 16px;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid transparent;
      transition: background-color 120ms ease;
    }
    .btn-primary {
      background: #F59E0B;
      color: #0D0F12;
    }
    .btn-primary:hover { background: #D97706; }
    .btn-secondary {
      background: #1E232B;
      color: #F1F3F5;
      border-color: #343C49;
    }
    .btn-secondary:hover { background: #262C36; }
    .hint {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid #262C36;
      font-size: 12px;
      color: #646E7D;
    }
  </style>
</head>
<body>
  <div class="panel">
    <div class="brand">
      <div class="mark"><div class="mark-inner"></div></div>
      <div class="brand-name" id="brand-label">Ironclad Blackout</div>
    </div>
    <div class="target" id="target-name">Blocked</div>
    <div class="meta">
      <strong id="block-name">Active Rule</strong> · <span class="status" id="state-label">Blocked</span><br/>
      <span id="detail-text">Enforced by Ironclad</span>
    </div>
    <div class="actions">
      <button id="start-btn" class="btn-primary" style="display:none;">Start Session</button>
      <button id="dismiss-btn" class="btn-primary" style="display:none;">Dismiss Preview</button>
      <button id="open-btn" class="btn-secondary">Open Ironclad</button>
    </div>
    <div class="hint" id="hint-text">
      Switch to an allowed tab or close this window to continue. No browser restart required.
    </div>
  </div>
  <script>
    let currentBlockId = null;
    const brandEl = document.getElementById('brand-label');
    const targetEl = document.getElementById('target-name');
    const blockNameEl = document.getElementById('block-name');
    const stateEl = document.getElementById('state-label');
    const detailEl = document.getElementById('detail-text');
    const startBtn = document.getElementById('start-btn');
    const dismissBtn = document.getElementById('dismiss-btn');
    const openBtn = document.getElementById('open-btn');
    const hintEl = document.getElementById('hint-text');

    startBtn.addEventListener('click', () => {
      if (currentBlockId && window.ironcladOverlay) {
        window.ironcladOverlay.startSession(currentBlockId);
      }
    });

    dismissBtn.addEventListener('click', () => {
      if (window.ironcladOverlay) {
        window.ironcladOverlay.dismissPreview();
      }
    });

    openBtn.addEventListener('click', () => {
      if (window.ironcladOverlay) {
        window.ironcladOverlay.openMain();
      }
    });

    if (window.ironcladOverlay) {
      window.ironcladOverlay.onUpdate((data) => {
        currentBlockId = data.blockId;
        brandEl.textContent = data.isPreview ? 'Ironclad Overlay Preview' : 'Ironclad Blackout';
        targetEl.textContent = data.matchedTarget;
        blockNameEl.textContent = data.blockName;
        stateEl.textContent = data.stateLabel;
        stateEl.className = data.stateLabel === 'Cooldown' ? 'status cooldown' : 'status';
        detailEl.textContent = data.isPreview && data.previewSecondsLeft
          ? data.detailText + ' (' + data.previewSecondsLeft + 's)'
          : data.detailText;

        if (data.isPreview) {
          startBtn.style.display = 'none';
          dismissBtn.style.display = 'inline-block';
          openBtn.style.display = 'none';
          hintEl.textContent = 'This preview closes automatically in a few seconds.';
        } else {
          dismissBtn.style.display = 'none';
          openBtn.style.display = 'inline-block';
          if (data.canStartSession && data.blockId) {
            startBtn.style.display = 'inline-block';
            startBtn.textContent = 'Start Session (' + data.sessionDurationMinutes + 'm)';
          } else {
            startBtn.style.display = 'none';
          }
          hintEl.textContent = data.targetType === 'website'
            ? 'Switch tabs in Firefox or start a session to unblock instantly without restarting your browser.'
            : 'Close or switch away from this application to dismiss the blackout.';
        }
      });
    }
  </script>
</body>
</html>`;

export class BlackoutOverlayManager {
  private win: BrowserWindow | null = null;
  private visible = false;
  private isLoaded = false;
  private pendingPayload: OverlayRenderPayload | null = null;
  private lastBounds: { x: number; y: number; width: number; height: number } | null = null;
  private previewTimer: NodeJS.Timeout | null = null;
  private previewCountdownInterval: NodeJS.Timeout | null = null;
  private previewActive = false;
  private matchedTarget: string | null = null;
  private matchedBlockName: string | null = null;

  public isVisible(): boolean {
    return this.visible;
  }

  public isPreviewActive(): boolean {
    return this.previewActive;
  }

  public getMatchedTarget(): string | null {
    return this.matchedTarget;
  }

  public getMatchedBlockName(): string | null {
    return this.matchedBlockName;
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }

    this.isLoaded = false;
    const win = new BrowserWindow({
      title: OVERLAY_WINDOW_TITLE,
      frame: false,
      transparent: false,
      backgroundColor: '#08090B',
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      closable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'overlayPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

    win.webContents.once('did-finish-load', () => {
      this.isLoaded = true;
      if (this.pendingPayload && !win.isDestroyed()) {
        win.webContents.send('ironclad:overlay-data', this.pendingPayload);
      }
    });

    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`;
    void win.loadURL(dataUrl);

    win.on('closed', () => {
      this.win = null;
      this.visible = false;
      this.isLoaded = false;
      this.lastBounds = null;
    });

    this.win = win;
    return win;
  }

  private sendPayload(payload: OverlayRenderPayload): void {
    this.pendingPayload = payload;
    if (this.win && !this.win.isDestroyed() && this.isLoaded) {
      this.win.webContents.send('ironclad:overlay-data', payload);
    }
  }

  private applyBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    const win = this.ensureWindow();
    const rounded = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(320, Math.round(bounds.width)),
      height: Math.max(220, Math.round(bounds.height)),
    };

    const changed =
      !this.lastBounds ||
      Math.abs(this.lastBounds.x - rounded.x) >= 2 ||
      Math.abs(this.lastBounds.y - rounded.y) >= 2 ||
      Math.abs(this.lastBounds.width - rounded.width) >= 2 ||
      Math.abs(this.lastBounds.height - rounded.height) >= 2;

    if (changed) {
      win.setBounds(rounded, false);
      this.lastBounds = rounded;
    }
  }

  public showForMatch(
    match: OverlayMatchResult,
    targetWin: ActiveWindowSnapshot,
    coverage: OverlayCoverage,
  ): void {
    if (this.previewActive) return;

    const win = this.ensureWindow();
    this.matchedTarget = match.matchedTarget;
    this.matchedBlockName = match.blockName;

    let dipRect: { x: number; y: number; width: number; height: number };

    if (coverage === 'fullscreen') {
      const centerPhys = {
        x: Math.round(targetWin.bounds.x + targetWin.bounds.width / 2),
        y: Math.round(targetWin.bounds.y + targetWin.bounds.height / 2),
      };
      const dipPt =
        process.platform === 'win32' ? screen.screenToDipPoint(centerPhys) : centerPhys;
      const display = screen.getDisplayNearestPoint(dipPt);
      dipRect = display.bounds;
    } else {
      const rawRect = {
        x: targetWin.bounds.x,
        y: targetWin.bounds.y,
        width: Math.max(320, targetWin.bounds.width),
        height: Math.max(220, targetWin.bounds.height),
      };
      dipRect =
        process.platform === 'win32' ? screen.screenToDipRect(win, rawRect) : rawRect;
    }

    this.applyBounds(dipRect);
    this.sendPayload({
      isPreview: false,
      blockId: match.blockId,
      blockName: match.blockName,
      matchedTarget: match.matchedTarget,
      targetType: match.targetType,
      stateLabel: match.stateLabel,
      detailText: match.detailText,
      canStartSession: match.canStartSession,
      sessionDurationMinutes: match.sessionDurationMinutes,
    });

    if (!this.visible) {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
      this.visible = true;
    }
  }

  public showTestPreview(coverage: OverlayCoverage, durationSeconds: number = 5): void {
    this.clearPreviewTimers();
    this.previewActive = true;
    const win = this.ensureWindow();
    const display = screen.getPrimaryDisplay();

    const bounds =
      coverage === 'fullscreen'
        ? display.bounds
        : {
            x: display.workArea.x + Math.round(display.workArea.width * 0.15),
            y: display.workArea.y + Math.round(display.workArea.height * 0.12),
            width: Math.round(display.workArea.width * 0.7),
            height: Math.round(display.workArea.height * 0.76),
          };

    this.applyBounds(bounds);

    let secondsLeft = durationSeconds;
    const pushFrame = () => {
      this.sendPayload({
        isPreview: true,
        blockId: null,
        blockName: 'Overlay Verification',
        matchedTarget: 'example-blocked-site.com',
        targetType: 'website',
        stateLabel: 'Blocked',
        detailText: 'Blackout Overlay is active and ready',
        canStartSession: false,
        sessionDurationMinutes: 15,
        previewSecondsLeft: secondsLeft,
      });
    };

    pushFrame();
    win.setAlwaysOnTop(true, 'screen-saver');
    win.show();
    this.visible = true;

    this.previewCountdownInterval = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        pushFrame();
      }
    }, 1000);

    this.previewTimer = setTimeout(() => {
      this.dismissPreview();
    }, durationSeconds * 1000);
  }

  public dismissPreview(): void {
    this.clearPreviewTimers();
    this.previewActive = false;
    this.hide();
  }

  private clearPreviewTimers(): void {
    if (this.previewTimer) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.previewCountdownInterval) {
      clearInterval(this.previewCountdownInterval);
      this.previewCountdownInterval = null;
    }
  }

  public hide(): void {
    if (this.previewActive) return;
    this.matchedTarget = null;
    this.matchedBlockName = null;
    if (this.visible && this.win && !this.win.isDestroyed()) {
      this.win.hide();
    }
    this.visible = false;
  }

  public destroy(): void {
    this.clearPreviewTimers();
    this.previewActive = false;
    if (this.win && !this.win.isDestroyed()) {
      this.win.setClosable(true);
      this.win.destroy();
    }
    this.win = null;
    this.visible = false;
  }
}
