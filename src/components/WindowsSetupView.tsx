import { Check, Copy, Eye, FolderSearch, Layers, Monitor, RefreshCw, Shield, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildFirefoxPoliciesPayload,
  buildHostsManagedSection,
} from '../../shared/engine';
import type {
  EnforcementMethod,
  EnforcementSummary,
  OverlayAppAction,
  OverlayCoverage,
  RuntimeStatus,
  SystemConfig,
} from '../../shared/types';
import { getClientBridge } from '../lib/clientBridge';

interface WindowsSetupViewProps {
  system: SystemConfig;
  runtime: RuntimeStatus;
  summary: EnforcementSummary;
  isLocked: boolean;
  onUpdateSystem: (partial: Partial<SystemConfig>) => Promise<{ ok: boolean; error?: string }>;
  onForceSync: () => Promise<{ ok: boolean; error?: string }>;
  onOpenUnlock: () => void;
}

const BUILD_COMMANDS = `# 1. Install dependencies
npm install

# 2. Run locally on Windows in development mode
npm run electron:dev

# 3. Package into a standalone Windows NSIS installer (.exe)
npm run dist:win
# Output installer: release\\Ironclad Setup 1.0.0.exe`;

export function WindowsSetupView({
  system,
  runtime,
  summary,
  isLocked,
  onUpdateSystem,
  onForceSync,
  onOpenUnlock,
}: WindowsSetupViewProps) {
  const [firefoxPath, setFirefoxPath] = useState(system.firefoxInstallPath);
  const [payloadTab, setPayloadTab] = useState<'firefox' | 'hosts'>('firefox');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);

  const usesOverlay = system.enforcementMethod === 'overlay' || system.enforcementMethod === 'both';
  const usesSystemFiles = system.enforcementMethod === 'system' || system.enforcementMethod === 'both';

  const hostsPreview = useMemo(() => {
    const managed = buildHostsManagedSection(summary.activeBlockedDomains);
    return (
      managed ||
      '# No websites are currently active in Ironclad.\r\n# When a Strict or Limit block is active in System mode, managed 0.0.0.0 and ::1 entries appear here.'
    );
  }, [summary.activeBlockedDomains]);

  const firefoxPolicyPreview = useMemo(() => {
    const obj = buildFirefoxPoliciesPayload(null, summary.activeBlockedDomains);
    return JSON.stringify(obj, null, 2);
  }, [summary.activeBlockedDomains]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in some sandboxed contexts
    }
  };

  const applySystemUpdate = async (partial: Partial<SystemConfig>, successText: string) => {
    if (isLocked) {
      onOpenUnlock();
      return;
    }
    setStatusMessage(null);
    setBusy(true);
    const res = await onUpdateSystem(partial);
    setBusy(false);
    setStatusMessage(
      res.ok
        ? { type: 'ok', text: successText }
        : { type: 'err', text: res.error ?? 'Unable to save system setting.' },
    );
  };

  const handleSaveSystemPath = async (e: React.FormEvent) => {
    e.preventDefault();
    await applySystemUpdate({ firefoxInstallPath: firefoxPath.trim() }, 'Firefox path updated.');
  };

  const handleDetectFirefox = async () => {
    setStatusMessage(null);
    const res = await getClientBridge().detectFirefoxPath();
    if (res.ok && res.data?.path) {
      setFirefoxPath(res.data.path);
      setStatusMessage({
        type: res.data.exists ? 'ok' : 'err',
        text: res.data.exists
          ? `Detected Firefox at ${res.data.path}`
          : `firefox.exe not found automatically (default: ${res.data.path})`,
      });
    }
  };

  const handleRelaunchAdmin = async () => {
    setStatusMessage(null);
    const res = await getClientBridge().relaunchAsAdmin();
    if (!res.ok) {
      setStatusMessage({
        type: 'err',
        text: res.error ?? 'Could not trigger Windows UAC elevation.',
      });
    }
  };

  const handleForceSync = async () => {
    setStatusMessage(null);
    setBusy(true);
    const res = await onForceSync();
    setBusy(false);
    setStatusMessage(
      res.ok
        ? { type: 'ok', text: 'Enforcement state synchronized.' }
        : { type: 'err', text: res.error ?? 'OS sync requires Electron running on Windows.' },
    );
  };

  const handleTestOverlay = async () => {
    setStatusMessage(null);
    const res = await getClientBridge().testOverlay();
    if (!res.ok) {
      setStatusMessage({
        type: 'err',
        text: res.error ?? 'Blackout overlay test requires the Windows Electron app.',
      });
    }
  };

  const methodOptions: Array<{
    id: EnforcementMethod;
    title: string;
    subtitle: string;
    detail: string;
    icon: typeof Monitor;
  }> = [
    {
      id: 'overlay',
      title: 'Blackout Overlay',
      subtitle: 'Instant · No Firefox restart',
      detail:
        'Watches Firefox address bar via Windows UI Automation and covers blocked tabs/apps with an always-on-top black overlay. Unblocks immediately on Start Session.',
      icon: Monitor,
    },
    {
      id: 'system',
      title: 'System Hosts + Policy',
      subtitle: 'Network-level · Requires Admin',
      detail:
        'Writes Firefox distribution/policies.json and Windows hosts file, and terminates apps with taskkill. Firefox requires a restart when rules change.',
      icon: Shield,
    },
    {
      id: 'both',
      title: 'Overlay + System',
      subtitle: 'Maximum friction · Requires Admin',
      detail:
        'Runs the instant Windows Blackout Overlay together with Windows hosts and Firefox policies.json enforcement.',
      icon: Layers,
    },
  ];

  return (
    <div className="max-w-[1040px] mx-auto px-6 py-6 space-y-6">
      {/* Enforcement Method Picker */}
      <section className="bg-[#171B21] border border-[#262C36] rounded-md divide-y divide-[#262C36]">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-semibold text-base text-[#F1F3F5]">
              Blocking Method
            </h2>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Choose how Ironclad enforces website and desktop application blocks on Windows.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {usesOverlay && (
              <button
                type="button"
                onClick={handleTestOverlay}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F59E0B] border border-[#343C49] whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Test Overlay (5s)</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleForceSync}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5] border border-[#343C49] whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Sync Now</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {methodOptions.map((opt) => {
              const Icon = opt.icon;
              const selected = system.enforcementMethod === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void applySystemUpdate(
                      { enforcementMethod: opt.id },
                      `Switched blocking method to ${opt.title}.`,
                    )
                  }
                  className={`p-4 rounded-md border text-left transition-colors space-y-2 ${
                    selected
                      ? 'bg-[#1E232B] border-[#F59E0B]'
                      : 'bg-[#12151A] border-[#262C36] hover:border-[#343C49]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Icon
                      className={`w-4 h-4 ${selected ? 'text-[#F59E0B]' : 'text-[#646E7D]'}`}
                    />
                    <span
                      className={`text-xs font-medium ${
                        selected ? 'text-[#F59E0B]' : 'text-[#646E7D]'
                      }`}
                    >
                      {selected ? 'Active' : 'Select'}
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#F1F3F5]">{opt.title}</div>
                    <div className="text-xs text-[#8E98A8] mt-0.5">{opt.subtitle}</div>
                  </div>
                  <p className="text-xs text-[#8E98A8] leading-relaxed">{opt.detail}</p>
                </button>
              );
            })}
          </div>

          {/* Overlay-specific options */}
          {usesOverlay && (
            <div className="p-4 rounded-md bg-[#12151A] border border-[#262C36] grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#CBD2DC]">Overlay Coverage Area</div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#171B21] border border-[#262C36] rounded-md">
                  {(
                    [
                      ['window', 'Blocked Window'],
                      ['fullscreen', 'Full Monitor'],
                    ] as Array<[OverlayCoverage, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void applySystemUpdate(
                          { overlayCoverage: val },
                          `Overlay coverage set to ${label}.`,
                        )
                      }
                      className={`py-1.5 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                        system.overlayCoverage === val
                          ? 'bg-[#1E232B] text-[#F1F3F5]'
                          : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#646E7D]">
                  Blocked Window tracks Firefox&apos;s exact position and size so other apps stay
                  usable.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[#CBD2DC]">
                  Blocked Desktop Apps (.exe) Behavior
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#171B21] border border-[#262C36] rounded-md">
                  {(
                    [
                      ['overlay', 'Cover with Blackout'],
                      ['taskkill', 'Terminate (taskkill)'],
                    ] as Array<[OverlayAppAction, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void applySystemUpdate(
                          { overlayAppAction: val },
                          `Desktop app action set to ${label}.`,
                        )
                      }
                      className={`py-1.5 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                        system.overlayAppAction === val
                          ? 'bg-[#1E232B] text-[#F1F3F5]'
                          : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#646E7D]">
                  Cover keeps the app open behind a blackout box; Terminate closes the process
                  immediately.
                </p>
              </div>
            </div>
          )}

          {statusMessage && (
            <p className={`text-xs ${statusMessage.type === 'ok' ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
              {statusMessage.text}
            </p>
          )}
        </div>
      </section>

      {/* Native Runtime & Admin Status */}
      <section className="bg-[#171B21] border border-[#262C36] rounded-md divide-y divide-[#262C36]">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-semibold text-base text-[#F1F3F5]">
              Windows Runtime & Paths
            </h2>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              {usesSystemFiles
                ? 'System Policy & Hosts mode requires Administrator privileges to write OS files.'
                : 'Blackout Overlay mode uses Windows UI Automation and works without Administrator privileges.'}
            </p>
          </div>

          {runtime.isElectron && !runtime.isAdmin && usesSystemFiles && (
            <button
              type="button"
              onClick={handleRelaunchAdmin}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Relaunch as Admin</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#262C36] text-xs">
          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Execution Environment</span>
              <span className="font-mono text-[#F1F3F5]">
                {runtime.isElectron ? `Electron (${runtime.platform})` : 'Browser UI Preview'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">UI Automation Watcher</span>
              <span
                className={`font-medium ${
                  !usesOverlay
                    ? 'text-[#646E7D]'
                    : runtime.overlayWatcherActive
                      ? 'text-[#22C55E]'
                      : runtime.overlayWatcherState === 'failed' || runtime.overlayWatcherError
                        ? 'text-[#EF4444]'
                        : 'text-[#F59E0B]'
                }`}
              >
                {!usesOverlay
                  ? 'Disabled in System mode'
                  : runtime.isElectron
                    ? runtime.overlayWatcherActive
                      ? 'Watching Firefox & Windows'
                      : runtime.overlayWatcherState === 'failed'
                        ? 'Failed (click Sync Now to retry)'
                        : runtime.overlayWatcherState === 'loading_uia'
                          ? 'Starting (loading UIAutomation)...'
                          : runtime.overlayWatcherState === 'compiling_win32'
                            ? 'Starting (initializing Win32)...'
                            : 'Starting (spawning watcher)...'
                    : 'Active on Windows Electron'}
              </span>
            </div>
            {usesOverlay && runtime.overlayWatcherError && (
              <div className="p-2.5 rounded bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs font-mono text-[#FCA5A5] break-words">
                {runtime.overlayWatcherError}
              </div>
            )}
            {usesOverlay && runtime.isElectron && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#8E98A8]">Last Foreground Window</span>
                <span
                  className="font-mono text-[#CBD2DC] truncate max-w-[260px]"
                  title={runtime.overlayLastDetected ?? 'Waiting for focus event'}
                >
                  {runtime.overlayLastDetected ?? 'Waiting...'}
                </span>
              </div>
            )}
            {!usesSystemFiles && runtime.isElectron && runtime.systemFilesHaveIroncladBlocks && (
              <div className="p-2.5 rounded bg-[#F59E0B]/10 border border-[#F59E0B]/40 text-xs text-[#FDE68A] leading-relaxed">
                Leftover Ironclad blocks were detected in Windows hosts or Firefox policies.json.
                Make sure no older Ironclad instance is still running in the System Tray, then run
                as Administrator and click <span className="font-semibold">Sync Now</span> to clear
                them.
              </div>
            )}
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Windows Admin Privileges</span>
              <span
                className={`font-medium ${
                  runtime.isElectron
                    ? runtime.isAdmin
                      ? 'text-[#22C55E]'
                      : usesSystemFiles
                        ? 'text-[#EF4444]'
                        : 'text-[#8E98A8]'
                    : 'text-[#8E98A8]'
                }`}
              >
                {runtime.isElectron
                  ? runtime.isAdmin
                    ? 'Elevated'
                    : usesSystemFiles
                      ? 'Not Elevated (Required for System mode)'
                      : 'Standard User (Sufficient for Overlay)'
                  : usesSystemFiles
                    ? 'Required for System mode'
                    : 'Optional for Overlay mode'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Local JSON Store</span>
              <span
                className="font-mono text-[#CBD2DC] truncate max-w-[260px]"
                title={runtime.configFilePath}
              >
                {runtime.configFilePath}
              </span>
            </div>
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Overlay Status</span>
              <span className="font-mono text-[#CBD2DC]">
                {runtime.overlayCurrentlyVisible && runtime.overlayMatchedTarget
                  ? `Covering ${runtime.overlayMatchedTarget}`
                  : 'Standby'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Windows Hosts Target</span>
              <span
                className="font-mono text-[#CBD2DC] truncate max-w-[260px]"
                title={runtime.hostsPath}
              >
                {runtime.hostsPath}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Firefox Policy Target</span>
              <span
                className="font-mono text-[#CBD2DC] truncate max-w-[260px]"
                title={runtime.firefoxPolicyPath}
              >
                {runtime.firefoxPolicyPath}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#8E98A8]">Last OS Sync</span>
              <span className="font-mono tabular-nums text-[#CBD2DC]">
                {runtime.lastSyncAt
                  ? new Date(runtime.lastSyncAt).toLocaleTimeString()
                  : 'Not synced yet'}
              </span>
            </div>
          </div>
        </div>

        {/* Firefox Path & Tray Options */}
        <form onSubmit={handleSaveSystemPath} className="p-5 space-y-4">
          {usesSystemFiles && (
            <div className="space-y-1.5">
              <label htmlFor="firefox-dir" className="block text-xs font-medium text-[#CBD2DC]">
                Mozilla Firefox Installation Directory (for policies.json)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="firefox-dir"
                  type="text"
                  value={firefoxPath}
                  disabled={isLocked}
                  onChange={(e) => setFirefoxPath(e.target.value)}
                  className="flex-1 min-w-[240px] px-3 py-2 rounded-md bg-[#12151A] border border-[#262C36] text-xs font-mono text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={handleDetectFirefox}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#CBD2DC] border border-[#343C49] whitespace-nowrap"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  <span>Detect Path</span>
                </button>
                <button
                  type="submit"
                  disabled={busy || isLocked}
                  className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] disabled:opacity-40 whitespace-nowrap"
                >
                  Save Path
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD2DC] cursor-pointer">
              <input
                type="checkbox"
                checked={system.minimizeToTrayOnClose}
                disabled={isLocked}
                onChange={(e) =>
                  void applySystemUpdate(
                    { minimizeToTrayOnClose: e.target.checked },
                    'System tray behavior updated.',
                  )
                }
                className="w-4 h-4 accent-[#F59E0B] rounded"
              />
              <span>Keep enforcing in Windows System Tray when window closes</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-[#CBD2DC] cursor-pointer">
              <input
                type="checkbox"
                checked={system.launchAtStartup}
                disabled={isLocked}
                onChange={(e) =>
                  void applySystemUpdate(
                    { launchAtStartup: e.target.checked },
                    'Windows startup preference updated.',
                  )
                }
                className="w-4 h-4 accent-[#F59E0B] rounded"
              />
              <span>Launch automatically on Windows sign-in</span>
            </label>
          </div>
        </form>
      </section>

      {/* Live Generated OS Payloads (when System Policy/Hosts mode is enabled) */}
      {usesSystemFiles && (
        <section className="bg-[#171B21] border border-[#262C36] rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#262C36] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#12151A] border border-[#262C36] rounded-md">
              <button
                type="button"
                onClick={() => setPayloadTab('firefox')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  payloadTab === 'firefox'
                    ? 'bg-[#1E232B] text-[#F1F3F5]'
                    : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                }`}
              >
                Firefox policies.json
              </button>
              <button
                type="button"
                onClick={() => setPayloadTab('hosts')}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  payloadTab === 'hosts'
                    ? 'bg-[#1E232B] text-[#F1F3F5]'
                    : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                }`}
              >
                Windows hosts Section
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  payloadTab,
                  payloadTab === 'firefox' ? firefoxPolicyPreview : hostsPreview,
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#CBD2DC] border border-[#343C49]"
            >
              {copiedId === payloadTab ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Output</span>
                </>
              )}
            </button>
          </div>

          <pre className="p-5 text-xs font-mono text-[#CBD2DC] bg-[#12151A] overflow-x-auto leading-6">
            {payloadTab === 'firefox' ? firefoxPolicyPreview : hostsPreview}
          </pre>
        </section>
      )}

      {/* Windows NSIS .exe Build Instructions */}
      <section className="bg-[#171B21] border border-[#262C36] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#262C36] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-sm text-[#F1F3F5]">
              Build Windows Installer (.exe via NSIS)
            </h3>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Packages the React UI, Windows UI Automation blackout overlay, and OS enforcement
              backend.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyText('build', BUILD_COMMANDS)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#CBD2DC] border border-[#343C49]"
          >
            {copiedId === 'build' ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Commands</span>
              </>
            )}
          </button>
        </div>

        <pre className="p-5 text-xs font-mono text-[#CBD2DC] bg-[#12151A] overflow-x-auto leading-6">
          {BUILD_COMMANDS}
        </pre>
      </section>

      {/* Recent real process terminations */}
      {runtime.isElectron && runtime.lastTerminatedProcesses.length > 0 && (
        <section className="bg-[#171B21] border border-[#262C36] rounded-md overflow-hidden">
          <div className="px-5 py-3 border-b border-[#262C36]">
            <h3 className="text-xs font-semibold text-[#F1F3F5]">
              Recent Terminated Processes (Windows taskkill)
            </h3>
          </div>
          <div className="divide-y divide-[#262C36]">
            {runtime.lastTerminatedProcesses.map((evt, idx) => (
              <div
                key={`${evt.name}-${evt.at}-${idx}`}
                className="px-5 py-2.5 flex items-center justify-between text-xs font-mono"
              >
                <span className="text-[#EF4444]">{evt.name}</span>
                <span className="tabular-nums text-[#646E7D]">
                  {new Date(evt.at).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
