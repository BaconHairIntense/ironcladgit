import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildFirefoxPoliciesPayload,
  DEFAULT_FIREFOX_DIR,
  DEFAULT_WINDOWS_HOSTS_PATH,
  HOSTS_BEGIN_MARKER,
  mergeHostsFileContent,
  PROTECTED_SYSTEM_PROCESSES,
} from '../shared/engine';
import type { RunningProcess, TerminatedProcessEvent } from '../shared/types';

const execFileAsync = promisify(execFile);

export interface SyncReport {
  hostsPath: string;
  firefoxPolicyPath: string;
  firefoxDetected: boolean;
  isAdmin: boolean;
  terminated: TerminatedProcessEvent[];
  error: string | null;
  systemFilesHaveIroncladBlocks: boolean;
}

export class WindowsEnforcer {
  private lastAppliedDomainsKey: string | null = null;
  private lastAppliedFirefoxPath: string | null = null;

  public async checkAdminPrivileges(): Promise<boolean> {
    if (process.platform !== 'win32') {
      return typeof process.getuid === 'function' ? process.getuid() === 0 : false;
    }

    try {
      // `net session` succeeds only when the process holds Windows Administrator privileges
      await execFileAsync('net', ['session'], { windowsHide: true, timeout: 4000 });
      return true;
    } catch {
      return false;
    }
  }

  public detectFirefoxDirectory(configuredPath?: string): { dir: string; exists: boolean } {
    const candidates: string[] = [];
    if (configuredPath && configuredPath.trim()) {
      candidates.push(configuredPath.trim());
    }
    candidates.push(
      DEFAULT_FIREFOX_DIR,
      'C:\\Program Files (x86)\\Mozilla Firefox',
      path.join(process.env.LOCALAPPDATA ?? '', 'Mozilla Firefox'),
    );

    for (const candidate of candidates) {
      if (!candidate) continue;
      const exePath = path.join(candidate, 'firefox.exe');
      if (fs.existsSync(exePath)) {
        return { dir: candidate, exists: true };
      }
    }

    return {
      dir: configuredPath?.trim() || DEFAULT_FIREFOX_DIR,
      exists: false,
    };
  }

  public getHostsPath(): string {
    return process.platform === 'win32' ? DEFAULT_WINDOWS_HOSTS_PATH : '/etc/hosts';
  }

  public getFirefoxPolicyPath(firefoxDir: string): string {
    return path.join(firefoxDir, 'distribution', 'policies.json');
  }

  private async syncHostsFile(domains: string[]): Promise<void> {
    const hostsPath = this.getHostsPath();
    const existing = fs.existsSync(hostsPath) ? fs.readFileSync(hostsPath, 'utf8') : '';
    const updated = mergeHostsFileContent(existing, domains);

    if (updated === existing) {
      return;
    }

    try {
      fs.writeFileSync(hostsPath, updated, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EACCES' || code === 'EPERM') {
        throw new Error(
          `Administrator privileges are required to modify ${hostsPath}. Relaunch Ironclad as Administrator.`,
        );
      }
      throw err;
    }

    if (process.platform === 'win32') {
      try {
        await execFileAsync('ipconfig', ['/flushdns'], { windowsHide: true, timeout: 5000 });
      } catch {
        // DNS flush failure is non-fatal if hosts was successfully written
      }
    }
  }

  private syncFirefoxPolicies(domains: string[], firefoxDir: string): boolean {
    const detected = this.detectFirefoxDirectory(firefoxDir);
    if (!detected.exists) {
      return false;
    }

    const distributionDir = path.join(detected.dir, 'distribution');
    const policyFilePath = path.join(distributionDir, 'policies.json');

    let existingJson: Record<string, unknown> | null = null;
    if (fs.existsSync(policyFilePath)) {
      try {
        existingJson = JSON.parse(fs.readFileSync(policyFilePath, 'utf8')) as Record<string, unknown>;
      } catch {
        existingJson = null;
      }
    }

    const payload = buildFirefoxPoliciesPayload(existingJson, domains);
    const serialized = `${JSON.stringify(payload, null, 2)}\r\n`;

    try {
      fs.mkdirSync(distributionDir, { recursive: true });
      const currentRaw = fs.existsSync(policyFilePath) ? fs.readFileSync(policyFilePath, 'utf8') : '';
      if (currentRaw !== serialized) {
        fs.writeFileSync(policyFilePath, serialized, 'utf8');
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EACCES' || code === 'EPERM') {
        throw new Error(
          `Administrator privileges are required to write Firefox policies at ${policyFilePath}. Relaunch Ironclad as Administrator.`,
        );
      }
      throw err;
    }

    return true;
  }

  public async listRunningProcesses(): Promise<RunningProcess[]> {
    if (process.platform !== 'win32') {
      return [];
    }

    const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
    });

    const grouped = new Map<string, RunningProcess>();
    const lines = stdout.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('"')) continue;

      // CSV format: "Image Name","PID","Session Name","Session#","Mem Usage"
      const cols = trimmed.split('","').map((c) => c.replace(/^"|"$/g, '').trim());
      const imageName = cols[0];
      if (!imageName || !imageName.toLowerCase().endsWith('.exe')) continue;
      if (PROTECTED_SYSTEM_PROCESSES.has(imageName.toLowerCase())) continue;

      const memStr = (cols[4] ?? '0').replace(/[^\d]/g, '');
      const memKb = Number.parseInt(memStr, 10) || 0;
      const key = imageName.toLowerCase();
      const existing = grouped.get(key);
      if (existing) {
        existing.instanceCount += 1;
        existing.memoryKb += memKb;
      } else {
        grouped.set(key, {
          name: imageName,
          instanceCount: 1,
          memoryKb: memKb,
        });
      }
    }

    return Array.from(grouped.values()).sort((a, b) => b.memoryKb - a.memoryKb);
  }

  private async enforceProcessBlocks(blockedApps: string[]): Promise<TerminatedProcessEvent[]> {
    if (process.platform !== 'win32' || blockedApps.length === 0) {
      return [];
    }

    const blockedLookup = new Set(blockedApps.map((app) => app.toLowerCase()));
    const running = await this.listRunningProcesses();
    const terminated: TerminatedProcessEvent[] = [];

    for (const proc of running) {
      if (!blockedLookup.has(proc.name.toLowerCase())) continue;
      if (PROTECTED_SYSTEM_PROCESSES.has(proc.name.toLowerCase())) continue;

      try {
        await execFileAsync('taskkill', ['/F', '/IM', proc.name], {
          windowsHide: true,
          timeout: 4000,
        });
        terminated.push({ name: proc.name, at: Date.now() });
      } catch {
        // Process may already have exited or require higher privilege
      }
    }

    return terminated;
  }

  public inspectSystemFilesHaveBlocks(firefoxDir: string): boolean {
    try {
      const hostsPath = this.getHostsPath();
      if (fs.existsSync(hostsPath)) {
        const hostsText = fs.readFileSync(hostsPath, 'utf8');
        if (hostsText.includes(HOSTS_BEGIN_MARKER)) {
          return true;
        }
      }
    } catch {
      // ignore read errors
    }

    try {
      const policyPath = this.getFirefoxPolicyPath(firefoxDir);
      if (fs.existsSync(policyPath)) {
        const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf8')) as {
          policies?: { WebsiteFilter?: { Block?: unknown[] } };
        };
        const blockList = parsed?.policies?.WebsiteFilter?.Block;
        if (Array.isArray(blockList) && blockList.length > 0) {
          return true;
        }
      }
    } catch {
      // ignore read/parse errors
    }

    return false;
  }

  public async syncEnforcement(
    activeDomains: string[],
    activeApps: string[],
    firefoxInstallPath: string,
    options: {
      enforcementMethod: 'overlay' | 'system' | 'both';
      overlayAppAction: 'overlay' | 'taskkill';
      forceFileWrite?: boolean;
    },
  ): Promise<SyncReport> {
    const isAdmin = await this.checkAdminPrivileges();
    const hostsPath = this.getHostsPath();
    const firefoxDetection = this.detectFirefoxDirectory(firefoxInstallPath);
    const firefoxPolicyPath = this.getFirefoxPolicyPath(firefoxDetection.dir);

    const useSystemFiles =
      options.enforcementMethod === 'system' || options.enforcementMethod === 'both';
    const effectiveDomains = useSystemFiles ? activeDomains : [];
    const domainsKey = `${useSystemFiles ? 'sys' : 'ovl'}:${effectiveDomains.join(',')}`;

    const shouldWriteFiles =
      Boolean(options.forceFileWrite) ||
      domainsKey !== this.lastAppliedDomainsKey ||
      firefoxDetection.dir !== this.lastAppliedFirefoxPath;

    let error: string | null = null;

    if (shouldWriteFiles) {
      if (useSystemFiles) {
        try {
          await this.syncHostsFile(effectiveDomains);
          if (firefoxDetection.exists) {
            this.syncFirefoxPolicies(effectiveDomains, firefoxDetection.dir);
          }
          this.lastAppliedDomainsKey = domainsKey;
          this.lastAppliedFirefoxPath = firefoxDetection.dir;
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
      } else {
        // Pure overlay mode: independently clear hosts and Firefox policies.json
        // so a permission failure on one never blocks cleanup of the other.
        try {
          await this.syncHostsFile([]);
        } catch {
          // Non-fatal in overlay mode
        }
        if (firefoxDetection.exists) {
          try {
            this.syncFirefoxPolicies([], firefoxDetection.dir);
          } catch {
            // Non-fatal in overlay mode
          }
        }
        this.lastAppliedDomainsKey = domainsKey;
        this.lastAppliedFirefoxPath = firefoxDetection.dir;
      }
    }

    const shouldTaskkill =
      options.enforcementMethod !== 'overlay' || options.overlayAppAction === 'taskkill';

    let terminated: TerminatedProcessEvent[] = [];
    if (shouldTaskkill) {
      try {
        terminated = await this.enforceProcessBlocks(activeApps);
      } catch (err) {
        if (!error) {
          error = err instanceof Error ? err.message : String(err);
        }
      }
    }

    const systemFilesHaveIroncladBlocks = this.inspectSystemFilesHaveBlocks(firefoxDetection.dir);

    return {
      hostsPath,
      firefoxPolicyPath,
      firefoxDetected: firefoxDetection.exists,
      isAdmin,
      terminated,
      error,
      systemFilesHaveIroncladBlocks,
    };
  }

  public async relaunchAsAdministrator(): Promise<{ ok: boolean; error?: string }> {
    if (process.platform !== 'win32') {
      return { ok: false, error: 'UAC elevation is only available on Windows.' };
    }

    try {
      const exePath = process.execPath;
      const args = process.argv.slice(1);
      const escapedExe = exePath.replace(/'/g, "''");
      const argList = args
        .map((a) => `'${a.replace(/'/g, "''")}'`)
        .join(', ');
      const psCommand = argList
        ? `Start-Process -FilePath '${escapedExe}' -ArgumentList @(${argList}) -Verb RunAs`
        : `Start-Process -FilePath '${escapedExe}' -Verb RunAs`;

      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCommand], {
        windowsHide: true,
        timeout: 15000,
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'UAC prompt was cancelled or failed.',
      };
    }
  }
}
