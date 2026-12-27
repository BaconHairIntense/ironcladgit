import { type ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { ActiveWindowSnapshot } from '../shared/types';

export const OVERLAY_WINDOW_TITLE = 'Ironclad Blackout Overlay';

const WATCHER_PS_SCRIPT = `
param(
  [string]$OverlayTitle = "Ironclad Blackout Overlay",
  [int]$PollMs = 300
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$csharp = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class IroncladWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    public static void EnablePerMonitorDpi() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch { }
    }

    public static string GetTitle(IntPtr hWnd) {
        var sb = new StringBuilder(512);
        int len = GetWindowText(hWnd, sb, sb.Capacity);
        return len > 0 ? sb.ToString() : "";
    }

    public static RECT GetExactBounds(IntPtr hWnd) {
        RECT rect;
        // DWMWA_EXTENDED_FRAME_BOUNDS (9) excludes invisible Windows 10/11 shadow borders
        int hr = DwmGetWindowAttribute(hWnd, 9, out rect, Marshal.SizeOf(typeof(RECT)));
        if (hr == 0 && (rect.Right - rect.Left) > 0 && (rect.Bottom - rect.Top) > 0) {
            return rect;
        }
        GetWindowRect(hWnd, out rect);
        return rect;
    }
}
"@

Add-Type -TypeDefinition $csharp -Language CSharp
[IroncladWin32]::EnablePerMonitorDpi()

$browserProcs = @(
  "firefox", "librewolf", "zen", "waterfox", "floorp",
  "chrome", "msedge", "brave", "vivaldi", "opera"
)

$urlBarIdCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
  "urlbar-input"
)

$editTypeCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Edit
)

function Get-BrowserUrl([IntPtr]$hwnd, [string]$procBase) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if ($null -eq $root) { return "" }

    # Fast path for Mozilla Firefox & Gecko forks: exact AutomationId "urlbar-input"
    if ($procBase -in @("firefox", "librewolf", "zen", "waterfox", "floorp")) {
      $urlNode = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $urlBarIdCond)
      if ($null -ne $urlNode) {
        $vp = $urlNode.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if ($null -ne $vp -and $vp.Current.Value) {
          return [string]$vp.Current.Value
        }
      }
    }

    # Generic fallback across Chromium / Firefox layouts
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editTypeCond)
    if ($null -ne $edits) {
      $limit = [Math]::Min($edits.Count, 12)
      for ($i = 0; $i -lt $limit; $i++) {
        $el = $edits.Item($i)
        $name = ""
        try { $name = [string]$el.Current.Name } catch { }
        $isAddressBar = ($name -match "(?i)address|search with|enter address|url|location")
        if ($isAddressBar) {
          try {
            $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
            if ($null -ne $vp -and $vp.Current.Value) {
              return [string]$vp.Current.Value
            }
          } catch { }
        }
      }
    }
  } catch { }
  return ""
}

$lastTrackedHwnd = [IntPtr]::Zero
$lastCachedHwnd = [IntPtr]::Zero
$lastCachedTitle = ""
$lastCachedUrl = ""
$lastUrlCheckTicks = 0L

while ($true) {
  try {
    $fg = [IroncladWin32]::GetForegroundWindow()
    $target = $fg

    if ($fg -ne [IntPtr]::Zero) {
      $fgTitle = [IroncladWin32]::GetTitle($fg)
      # If user clicked our own blackout overlay, keep tracking the underlying target window
      if ($fgTitle -eq $OverlayTitle) {
        if ($lastTrackedHwnd -ne [IntPtr]::Zero -and
            [IroncladWin32]::IsWindow($lastTrackedHwnd) -and
            [IroncladWin32]::IsWindowVisible($lastTrackedHwnd) -and
            -not [IroncladWin32]::IsIconic($lastTrackedHwnd)) {
          $target = $lastTrackedHwnd
        } else {
          $target = [IntPtr]::Zero
        }
      } else {
        $lastTrackedHwnd = $fg
      }
    }

    if ($target -eq [IntPtr]::Zero -or -not [IroncladWin32]::IsWindowVisible($target)) {
      [Console]::Out.WriteLine("null")
      [Console]::Out.Flush()
      Start-Sleep -Milliseconds $PollMs
      continue
    }

    [uint32]$winPid = 0
    [void][IroncladWin32]::GetWindowThreadProcessId($target, [ref]$winPid)
    $procBase = ""
    try {
      $procObj = [System.Diagnostics.Process]::GetProcessById([int]$winPid)
      $procBase = $procObj.ProcessName.ToLowerInvariant()
    } catch { }

    $title = [IroncladWin32]::GetTitle($target)
    $isMin = [IroncladWin32]::IsIconic($target)
    $rect = [IroncladWin32]::GetExactBounds($target)
    $isBrowser = $browserProcs -contains $procBase

    $url = ""
    if ($isBrowser -and -not $isMin) {
      $nowTicks = [DateTime]::UtcNow.Ticks
      $titleChanged = ($target -ne $lastCachedHwnd) -or ($title -ne $lastCachedTitle)
      $staleCache = (($nowTicks - $lastUrlCheckTicks) -gt 9000000L) # 900ms refresh even if title didn't change
      if ($titleChanged -or $staleCache -or [string]::IsNullOrEmpty($lastCachedUrl)) {
        $url = Get-BrowserUrl $target $procBase
        $lastCachedHwnd = $target
        $lastCachedTitle = $title
        $lastCachedUrl = $url
        $lastUrlCheckTicks = $nowTicks
      } else {
        $url = $lastCachedUrl
      }
    }

    $payload = @{
      hwnd = $target.ToInt64().ToString()
      pid = [int]$winPid
      processName = if ($procBase) { "$procBase.exe" } else { "" }
      title = $title
      url = $url
      isBrowser = [bool]$isBrowser
      isMinimized = [bool]$isMin
      bounds = @{
        x = $rect.Left
        y = $rect.Top
        width = [Math]::Max(0, $rect.Right - $rect.Left)
        height = [Math]::Max(0, $rect.Bottom - $rect.Top)
      }
    } | ConvertTo-Json -Compress

    [Console]::Out.WriteLine($payload)
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine("null")
    [Console]::Out.Flush()
  }

  Start-Sleep -Milliseconds $PollMs
}
`;

export class WindowsOverlayWatcher extends EventEmitter {
  private readonly scriptPath: string;
  private child: ChildProcess | null = null;
  private running = false;
  private restartCount = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private lastWindow: ActiveWindowSnapshot | null = null;

  constructor(userDataDir: string) {
    super();
    fs.mkdirSync(userDataDir, { recursive: true });
    this.scriptPath = path.join(userDataDir, 'win-uia-watcher.ps1');
  }

  public isActive(): boolean {
    return this.running && this.child !== null && !this.child.killed;
  }

  public getLastWindow(): ActiveWindowSnapshot | null {
    return this.lastWindow;
  }

  public start(): void {
    if (process.platform !== 'win32') {
      return;
    }
    if (this.running) return;
    this.running = true;
    this.restartCount = 0;
    this.spawnWorker();
  }

  public stop(): void {
    this.running = false;
    this.lastWindow = null;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore if already exited
      }
      this.child = null;
    }
    this.emit('status', false);
  }

  private spawnWorker(): void {
    if (!this.running) return;

    try {
      fs.writeFileSync(this.scriptPath, WATCHER_PS_SCRIPT, 'utf8');
    } catch {
      this.emit('status', false);
      return;
    }

    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Sta',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        this.scriptPath,
        '-OverlayTitle',
        OVERLAY_WINDOW_TITLE,
        '-PollMs',
        '300',
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    this.child = child;
    this.emit('status', true);

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (trimmed === 'null') {
          this.lastWindow = null;
          this.emit('window', null);
          return;
        }
        try {
          const parsed = JSON.parse(trimmed) as ActiveWindowSnapshot;
          this.lastWindow = parsed;
          this.restartCount = 0;
          this.emit('window', parsed);
        } catch {
          // Ignore malformed or partial lines
        }
      });
    }

    child.on('exit', () => {
      if (this.child === child) {
        this.child = null;
      }
      this.emit('status', false);

      if (this.running && this.restartCount < 5) {
        this.restartCount += 1;
        const delayMs = Math.min(8000, 1000 * this.restartCount);
        this.restartTimer = setTimeout(() => {
          this.spawnWorker();
        }, delayMs);
      }
    });

    child.on('error', () => {
      if (this.child === child) {
        this.child = null;
      }
      this.emit('status', false);
    });
  }
}
