import { type ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { ActiveWindowSnapshot, OverlayWatcherState } from '../shared/types';

export const OVERLAY_WINDOW_TITLE = 'Ironclad Blackout Overlay';

const WATCHER_PS_SCRIPT = `param(
  [string]$OverlayTitle = "Ironclad Blackout Overlay",
  [int]$PollMs = 300
)

# Use direct StreamWriter on stdout/stderr so headless GUI Electron processes
# never throw "IOException: The handle is invalid" on [Console]::OutputEncoding.
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$outWriter = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8NoBom)
$outWriter.AutoFlush = $true
$errWriter = New-Object System.IO.StreamWriter([Console]::OpenStandardError(), $utf8NoBom)
$errWriter.AutoFlush = $true

function Emit-Line([string]$text) {
  $outWriter.WriteLine($text)
}

function Emit-Error([string]$text) {
  $errWriter.WriteLine($text)
}

Emit-Line '{"__stage":"loading_uia"}'

try {
  Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
  Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
} catch {
  Emit-Error ("Failed to load UIAutomation assemblies: " + $_.Exception.Message)
  exit 1
}

Emit-Line '{"__stage":"compiling_win32"}'

$csharp = @'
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
        int hr = DwmGetWindowAttribute(hWnd, 9, out rect, Marshal.SizeOf(typeof(RECT)));
        if (hr == 0 && (rect.Right - rect.Left) > 0 && (rect.Bottom - rect.Top) > 0) {
            return rect;
        }
        GetWindowRect(hWnd, out rect);
        return rect;
    }
}
'@

try {
  Add-Type -TypeDefinition $csharp -Language CSharp -ErrorAction Stop
  [IroncladWin32]::EnablePerMonitorDpi()
} catch {
  Emit-Error ("Failed to compile Win32 helper: " + $_.Exception.Message)
  exit 1
}

$ErrorActionPreference = "SilentlyContinue"

$browserProcs = @(
  "firefox", "librewolf", "zen", "waterfox", "floorp",
  "chrome", "msedge", "brave", "vivaldi", "opera"
)

$geckoProcs = @("firefox", "librewolf", "zen", "waterfox", "floorp")

$urlBarIdCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
  "urlbar-input"
)

$editTypeCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Edit
)

function Get-ElementValue($el) {
  if ($null -eq $el) { return "" }
  $patternObj = $null
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$patternObj)) {
    $vp = [System.Windows.Automation.ValuePattern]$patternObj
    if ($null -ne $vp -and $null -ne $vp.Current.Value) {
      return [string]$vp.Current.Value
    }
  }
  return ""
}

function Get-BrowserUrl([IntPtr]$hwnd, [string]$procBase) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if ($null -eq $root) { return "" }

    if ($geckoProcs -contains $procBase) {
      $urlNode = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $urlBarIdCond)
      if ($null -ne $urlNode) {
        $val = Get-ElementValue $urlNode
        if (-not [string]::IsNullOrWhiteSpace($val)) {
          return $val
        }
      }
    }

    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editTypeCond)
    if ($null -ne $edits) {
      $limit = [Math]::Min($edits.Count, 12)
      for ($i = 0; $i -lt $limit; $i++) {
        $el = $edits.Item($i)
        $name = ""
        try { $name = [string]$el.Current.Name } catch { }
        if ($name -match "(?i)address|search with|enter address|url|location") {
          $val = Get-ElementValue $el
          if (-not [string]::IsNullOrWhiteSpace($val)) {
            return $val
          }
        }
      }
    }
  } catch { }
  return ""
}

Emit-Line '{"__ready":true}'

$lastTrackedHwnd = [IntPtr]::Zero
$lastCachedHwnd = [IntPtr]::Zero
$lastCachedTitle = ""
$lastCachedUrl = ""
[int64]$lastUrlCheckTicks = 0
[int64]$cacheTtlTicks = 9000000

while ($true) {
  try {
    $fg = [IroncladWin32]::GetForegroundWindow()
    $target = $fg

    if ($fg -ne [IntPtr]::Zero) {
      $fgTitle = [IroncladWin32]::GetTitle($fg)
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
      Emit-Line "null"
      Start-Sleep -Milliseconds $PollMs
      continue
    }

    [uint32]$winPid = 0
    [void][IroncladWin32]::GetWindowThreadProcessId($target, [ref]$winPid)
    $procBase = ""
    try {
      $procObj = [System.Diagnostics.Process]::GetProcessById([int]$winPid)
      if ($null -ne $procObj) {
        $procBase = $procObj.ProcessName.ToLowerInvariant()
      }
    } catch { }

    $procName = ""
    if (-not [string]::IsNullOrEmpty($procBase)) {
      $procName = "$procBase.exe"
    }

    $title = [IroncladWin32]::GetTitle($target)
    $isMin = [IroncladWin32]::IsIconic($target)
    $rect = [IroncladWin32]::GetExactBounds($target)
    $isBrowser = $browserProcs -contains $procBase

    $url = ""
    if ($isBrowser -and -not $isMin) {
      [int64]$nowTicks = [DateTime]::UtcNow.Ticks
      $titleChanged = ($target -ne $lastCachedHwnd) -or ($title -ne $lastCachedTitle)
      $staleCache = (($nowTicks - $lastUrlCheckTicks) -gt $cacheTtlTicks)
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

    $boundsObj = @{
      x = [int]$rect.Left
      y = [int]$rect.Top
      width = [int][Math]::Max(0, $rect.Right - $rect.Left)
      height = [int][Math]::Max(0, $rect.Bottom - $rect.Top)
    }

    $payloadObj = @{
      hwnd = $target.ToInt64().ToString()
      pid = [int]$winPid
      processName = $procName
      title = $title
      url = $url
      isBrowser = [bool]$isBrowser
      isMinimized = [bool]$isMin
      bounds = $boundsObj
    }

    $json = $payloadObj | ConvertTo-Json -Compress -Depth 4
    Emit-Line $json
  } catch {
    Emit-Line "null"
  }

  Start-Sleep -Milliseconds $PollMs
}
`;

function resolveWindowsPowerShellPath(): string {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const fullPath = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (fs.existsSync(fullPath)) {
    return fullPath;
  }
  return 'powershell.exe';
}

export class WindowsOverlayWatcher extends EventEmitter {
  private readonly scriptPath: string;
  private child: ChildProcess | null = null;
  private desiredRunning = false;
  private state: OverlayWatcherState = 'stopped';
  private restartCount = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private startupTimeout: NodeJS.Timeout | null = null;
  private lastWindow: ActiveWindowSnapshot | null = null;
  private lastError: string | null = null;

  constructor(userDataDir: string) {
    super();
    fs.mkdirSync(userDataDir, { recursive: true });
    this.scriptPath = path.join(userDataDir, 'win-uia-watcher.ps1');
  }

  public isActive(): boolean {
    return this.state === 'running' && this.child !== null && !this.child.killed;
  }

  public getState(): OverlayWatcherState {
    return this.state;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getLastWindow(): ActiveWindowSnapshot | null {
    return this.lastWindow;
  }

  public getLastDetectedLabel(): string | null {
    const win = this.lastWindow;
    if (!win || !win.processName) return null;
    if (win.isBrowser && win.url) {
      return `${win.processName} · ${win.url}`;
    }
    if (win.title) {
      return `${win.processName} · ${win.title.slice(0, 60)}`;
    }
    return win.processName;
  }

  private setState(nextState: OverlayWatcherState, errorMsg: string | null = this.lastError): void {
    this.state = nextState;
    this.lastError = errorMsg;
    this.emit('status', this.isActive(), this.state, this.lastError);
  }

  private clearTimers(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.startupTimeout) {
      clearTimeout(this.startupTimeout);
      this.startupTimeout = null;
    }
  }

  /**
   * Starts the watcher if it is currently stopped.
   * Does NOT interrupt an in-progress startup or wipe a failed error state.
   */
  public ensureStarted(): void {
    if (process.platform !== 'win32') return;
    if (this.desiredRunning) return;
    this.desiredRunning = true;
    this.restartCount = 0;
    this.lastError = null;
    this.spawnWorker();
  }

  /**
   * Explicitly restarts the watcher (e.g., user clicked Sync Now / Restart Watcher).
   */
  public restart(): void {
    this.stop();
    this.ensureStarted();
  }

  public stop(): void {
    this.desiredRunning = false;
    this.lastWindow = null;
    this.clearTimers();
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
    this.setState('stopped', null);
  }

  private spawnWorker(): void {
    if (!this.desiredRunning) return;
    this.clearTimers();

    try {
      fs.writeFileSync(this.scriptPath, WATCHER_PS_SCRIPT, 'utf8');
    } catch (err) {
      const msg =
        err instanceof Error ? `Cannot write watcher script: ${err.message}` : 'Cannot write watcher script.';
      this.setState('failed', msg);
      return;
    }

    this.setState('spawning', null);
    const psExe = resolveWindowsPowerShellPath();
    let stderrBuffer = '';

    const child = spawn(
      psExe,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Sta',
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

    // Surface an explicit diagnostic if PowerShell hangs for >15 seconds without reaching ready
    this.startupTimeout = setTimeout(() => {
      if (this.child === child && this.state !== 'running') {
        const detail = stderrBuffer
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        this.setState(
          'failed',
          detail ||
            `PowerShell watcher timed out during stage "${this.state}" (15s). Antivirus or PowerShell policy may be blocking script execution.`,
        );
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
    }, 15000);

    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderrBuffer = `${stderrBuffer}${chunk}`.slice(-1200);
        const firstLine = stderrBuffer
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        if (firstLine && this.state !== 'running') {
          this.lastError = firstLine;
          this.emit('status', this.isActive(), this.state, this.lastError);
        }
      });
    }

    if (child.stdout) {
      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        if (trimmed === 'null') {
          if (this.state !== 'running') {
            this.clearTimers();
            this.restartCount = 0;
            this.setState('running', null);
          }
          this.lastWindow = null;
          this.emit('window', null);
          return;
        }

        try {
          const parsed = JSON.parse(trimmed) as Partial<ActiveWindowSnapshot> & {
            __ready?: boolean;
            __stage?: string;
          };

          if (parsed.__stage === 'loading_uia' || parsed.__stage === 'compiling_win32') {
            if (this.state !== 'running') {
              this.setState(parsed.__stage, this.lastError);
            }
            return;
          }

          if (parsed.__ready) {
            this.clearTimers();
            this.restartCount = 0;
            this.setState('running', null);
            return;
          }

          if (this.state !== 'running') {
            this.clearTimers();
            this.restartCount = 0;
            this.setState('running', null);
          }

          this.lastWindow = parsed as ActiveWindowSnapshot;
          this.emit('window', this.lastWindow);
        } catch {
          // Ignore non-JSON lines
        }
      });
    }

    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null;
      }
      this.clearTimers();

      if (!this.desiredRunning) {
        this.setState('stopped', null);
        return;
      }

      const errDetail = stderrBuffer
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);

      const finalMsg =
        errDetail ||
        this.lastError ||
        `PowerShell watcher exited unexpectedly (exit code ${code ?? 'unknown'}).`;

      if (this.restartCount < 2) {
        this.restartCount += 1;
        this.setState('failed', `${finalMsg} (retrying ${this.restartCount}/2...)`);
        this.restartTimer = setTimeout(() => {
          this.spawnWorker();
        }, 2500);
      } else {
        this.setState('failed', finalMsg);
      }
    });

    child.on('error', (err) => {
      if (this.child === child) {
        this.child = null;
      }
      this.clearTimers();
      this.setState('failed', `Failed to launch PowerShell (${psExe}): ${err.message}`);
    });
  }
}
