import { Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DAY_LABELS,
  normalizeAppProcess,
  normalizeDomain,
} from '../../shared/engine';
import type {
  BlockMode,
  BlockRule,
  RunningProcess,
  TimeWindow,
} from '../../shared/types';
import { getClientBridge } from '../lib/clientBridge';

interface BlockEditorModalProps {
  initialBlock: BlockRule | null;
  isElectron: boolean;
  onClose: () => void;
  onSave: (
    block: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => Promise<{ ok: boolean; error?: string }>;
}

const COMMON_WINDOWS_APPS = ['Discord.exe', 'steam.exe', 'Spotify.exe', 'EpicGamesLauncher.exe', 'WhatsApp.exe'];

export function BlockEditorModal({
  initialBlock,
  isElectron,
  onClose,
  onSave,
}: BlockEditorModalProps) {
  const [name, setName] = useState(initialBlock?.name ?? '');
  const [enabled, setEnabled] = useState(initialBlock?.enabled ?? true);
  const [mode, setMode] = useState<BlockMode>(initialBlock?.mode ?? 'strict');

  const [websites, setWebsites] = useState<string[]>(initialBlock?.websites ?? []);
  const [websiteInput, setWebsiteInput] = useState('');
  const [websiteError, setWebsiteError] = useState<string | null>(null);

  const [apps, setApps] = useState<string[]>(initialBlock?.apps ?? []);
  const [appInput, setAppInput] = useState('');
  const [appError, setAppError] = useState<string | null>(null);

  const [runningProcesses, setRunningProcesses] = useState<RunningProcess[]>([]);
  const [loadingProcesses, setLoadingProcesses] = useState(false);
  const [showProcessPicker, setShowProcessPicker] = useState(false);

  // Strict config
  const [alwaysOn, setAlwaysOn] = useState(initialBlock?.strictConfig.alwaysOn ?? false);
  const [days, setDays] = useState<number[]>(
    initialBlock?.strictConfig.days ?? [1, 2, 3, 4, 5],
  );
  const [windows, setWindows] = useState<TimeWindow[]>(
    initialBlock?.strictConfig.windows ?? [{ id: 'w1', start: '09:00', end: '17:00' }],
  );

  // Limit config
  const [dailyQuotaMinutes, setDailyQuotaMinutes] = useState(
    initialBlock?.limitConfig.dailyQuotaMinutes ?? 60,
  );
  const [sessionDurationMinutes, setSessionDurationMinutes] = useState(
    initialBlock?.limitConfig.sessionDurationMinutes ?? 15,
  );
  const [maxSessionsPerDay, setMaxSessionsPerDay] = useState(
    initialBlock?.limitConfig.maxSessionsPerDay ?? 4,
  );
  const [spacingEnabled, setSpacingEnabled] = useState(
    initialBlock?.limitConfig.spacingEnabled ?? true,
  );
  const [spacingMinutes, setSpacingMinutes] = useState(
    initialBlock?.limitConfig.spacingMinutes ?? 30,
  );

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handleAddWebsites = () => {
    setWebsiteError(null);
    const tokens = websiteInput
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;

    const added: string[] = [];
    const rejected: string[] = [];

    for (const token of tokens) {
      const normalized = normalizeDomain(token);
      if (!normalized) {
        rejected.push(token);
      } else if (!websites.includes(normalized) && !added.includes(normalized)) {
        added.push(normalized);
      }
    }

    if (added.length > 0) {
      setWebsites((prev) => [...prev, ...added]);
    }

    if (rejected.length > 0) {
      setWebsiteError(`Invalid domain(s): ${rejected.join(', ')}`);
      setWebsiteInput(rejected.join(' '));
    } else {
      setWebsiteInput('');
    }
  };

  const handleAddApp = (rawValue?: string) => {
    setAppError(null);
    const source = rawValue ?? appInput;
    const res = normalizeAppProcess(source);
    if (!res.value) {
      setAppError(res.error ?? 'Invalid executable name.');
      return;
    }
    if (!apps.some((a) => a.toLowerCase() === res.value!.toLowerCase())) {
      setApps((prev) => [...prev, res.value!]);
    }
    if (!rawValue) {
      setAppInput('');
    }
  };

  const loadRunningProcesses = async () => {
    setLoadingProcesses(true);
    setAppError(null);
    const res = await getClientBridge().listRunningProcesses();
    setLoadingProcesses(false);
    if (res.ok && res.data) {
      setRunningProcesses(res.data);
      setShowProcessPicker(true);
    } else {
      setAppError(res.error ?? 'Could not list running Windows processes.');
    }
  };

  const toggleDay = (dayIndex: number) => {
    setDays((prev) =>
      prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex].sort((a, b) => a - b),
    );
  };

  const addWindow = () => {
    setWindows((prev) => [
      ...prev,
      { id: `w_${Date.now()}`, start: '19:00', end: '22:00' },
    ]);
  };

  const updateWindow = (id: string, field: 'start' | 'end', value: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, [field]: value } : w)));
  };

  const removeWindow = (id: string) => {
    setWindows((prev) => prev.filter((w) => w.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    // Flush pending inputs if user forgot to click Add
    const finalWebsites = [...websites];
    if (websiteInput.trim()) {
      for (const token of websiteInput.split(/[\s,;]+/).filter(Boolean)) {
        const norm = normalizeDomain(token);
        if (!norm) {
          setSubmitError(`Invalid domain: ${token}`);
          return;
        }
        if (!finalWebsites.includes(norm)) finalWebsites.push(norm);
      }
    }

    const finalApps = [...apps];
    if (appInput.trim()) {
      const res = normalizeAppProcess(appInput);
      if (!res.value) {
        setSubmitError(res.error ?? 'Invalid executable name.');
        return;
      }
      if (!finalApps.some((a) => a.toLowerCase() === res.value!.toLowerCase())) {
        finalApps.push(res.value);
      }
    }

    setSaving(true);
    const result = await onSave({
      id: initialBlock?.id,
      name: name.trim(),
      enabled,
      mode,
      websites: finalWebsites,
      apps: finalApps,
      strictConfig: {
        alwaysOn,
        days,
        windows,
      },
      limitConfig: {
        dailyQuotaMinutes: Math.max(1, Number(dailyQuotaMinutes) || 1),
        sessionDurationMinutes: Math.max(1, Number(sessionDurationMinutes) || 1),
        maxSessionsPerDay: Math.max(1, Number(maxSessionsPerDay) || 1),
        spacingEnabled,
        spacingMinutes: Math.max(1, Number(spacingMinutes) || 1),
      },
    });
    setSaving(false);

    if (!result.ok) {
      setSubmitError(result.error ?? 'Unable to save block.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="block-editor-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-[#171B21] border border-[#343C49] rounded-md flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#262C36] flex items-center justify-between">
          <h2 id="block-editor-title" className="font-display font-semibold text-base text-[#F1F3F5]">
            {initialBlock ? 'Edit Block Rule' : 'Create Block Rule'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded text-[#8E98A8] hover:text-[#F1F3F5] hover:bg-[#1E232B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-6">
          {/* Block Name & Enabled */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-end">
            <div className="space-y-1.5">
              <label htmlFor="block-name" className="block text-xs font-medium text-[#CBD2DC]">
                Block Name
              </label>
              <input
                id="block-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Social Media & Streaming, Gaming Launchers"
                className="w-full px-3 py-2 rounded-md text-sm bg-[#12151A] border border-[#262C36] text-[#F1F3F5] placeholder:text-[#646E7D] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            <label className="inline-flex items-center gap-2.5 pb-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#F59E0B] rounded"
              />
              <span className="text-xs text-[#CBD2DC]">Enabled immediately</span>
            </label>
          </div>

          {/* Websites (Firefox + Windows Hosts) */}
          <div className="space-y-2.5 pt-4 border-t border-[#262C36]">
            <div>
              <label htmlFor="website-input" className="block text-xs font-medium text-[#CBD2DC]">
                Websites to Block (Firefox Policies + Windows Hosts)
              </label>
              <p className="text-xs text-[#646E7D] mt-0.5">
                Enter domains like youtube.com or reddit.com. Both root and www subdomains are
                blocked automatically.
              </p>
            </div>

            <div className="flex gap-2">
              <input
                id="website-input"
                type="text"
                value={websiteInput}
                onChange={(e) => setWebsiteInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddWebsites();
                  }
                }}
                placeholder="youtube.com, reddit.com, x.com"
                className="flex-1 px-3 py-2 rounded-md text-xs font-mono bg-[#12151A] border border-[#262C36] text-[#F1F3F5] placeholder:text-[#646E7D] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddWebsites}
                className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5] border border-[#343C49] whitespace-nowrap"
              >
                Add
              </button>
            </div>

            {websiteError && <p className="text-xs text-[#EF4444]">{websiteError}</p>}

            {websites.length > 0 && (
              <div className="bg-[#12151A] border border-[#262C36] rounded-md divide-y divide-[#262C36] max-h-36 overflow-y-auto">
                {websites.map((domain) => (
                  <div
                    key={domain}
                    className="px-3 py-1.5 flex items-center justify-between text-xs font-mono text-[#CBD2DC]"
                  >
                    <span>{domain}</span>
                    <button
                      type="button"
                      onClick={() => setWebsites((prev) => prev.filter((d) => d !== domain))}
                      className="text-[#646E7D] hover:text-[#EF4444] p-0.5"
                      aria-label={`Remove ${domain}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Desktop Applications (.exe) */}
          <div className="space-y-2.5 pt-4 border-t border-[#262C36]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label htmlFor="app-input" className="block text-xs font-medium text-[#CBD2DC]">
                  Windows Desktop Apps (.exe)
                </label>
                <p className="text-xs text-[#646E7D] mt-0.5">
                  Monitored via tasklist and terminated via taskkill /F /IM when active.
                </p>
              </div>
              {isElectron && (
                <button
                  type="button"
                  onClick={loadRunningProcesses}
                  disabled={loadingProcesses}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F59E0B] border border-[#343C49] whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingProcesses ? 'animate-spin' : ''}`} />
                  <span>Pick Running App</span>
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <input
                id="app-input"
                type="text"
                value={appInput}
                onChange={(e) => setAppInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddApp();
                  }
                }}
                placeholder="Discord.exe"
                className="flex-1 px-3 py-2 rounded-md text-xs font-mono bg-[#12151A] border border-[#262C36] text-[#F1F3F5] placeholder:text-[#646E7D] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleAddApp()}
                className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5] border border-[#343C49] whitespace-nowrap"
              >
                Add
              </button>
            </div>

            {/* Quick common executables helper */}
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#646E7D]">
              <span>Quick add:</span>
              {COMMON_WINDOWS_APPS.map((exe) => (
                <button
                  key={exe}
                  type="button"
                  onClick={() => handleAddApp(exe)}
                  className="font-mono text-[#8E98A8] hover:text-[#F59E0B] transition-colors"
                >
                  +{exe}
                </button>
              ))}
            </div>

            {appError && <p className="text-xs text-[#EF4444]">{appError}</p>}

            {showProcessPicker && runningProcesses.length > 0 && (
              <div className="bg-[#12151A] border border-[#343C49] rounded-md overflow-hidden">
                <div className="px-3 py-2 border-b border-[#262C36] flex items-center justify-between text-xs text-[#8E98A8]">
                  <span>Currently Running Windows Processes</span>
                  <button
                    type="button"
                    onClick={() => setShowProcessPicker(false)}
                    className="text-[#646E7D] hover:text-[#F1F3F5]"
                  >
                    Close
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-[#262C36]">
                  {runningProcesses.map((proc) => (
                    <button
                      key={proc.name}
                      type="button"
                      onClick={() => handleAddApp(proc.name)}
                      className="w-full px-3 py-1.5 flex items-center justify-between text-xs hover:bg-[#1E232B] text-left"
                    >
                      <span className="font-mono text-[#F1F3F5]">{proc.name}</span>
                      <span className="font-mono tabular-nums text-[#646E7D]">
                        {Math.round(proc.memoryKb / 1024)} MB
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {apps.length > 0 && (
              <div className="bg-[#12151A] border border-[#262C36] rounded-md divide-y divide-[#262C36] max-h-36 overflow-y-auto">
                {apps.map((exe) => (
                  <div
                    key={exe}
                    className="px-3 py-1.5 flex items-center justify-between text-xs font-mono text-[#CBD2DC]"
                  >
                    <span>{exe}</span>
                    <button
                      type="button"
                      onClick={() => setApps((prev) => prev.filter((a) => a !== exe))}
                      className="text-[#646E7D] hover:text-[#EF4444] p-0.5"
                      aria-label={`Remove ${exe}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Blocking Mode Selector */}
          <div className="space-y-4 pt-4 border-t border-[#262C36]">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[#CBD2DC]">Blocking Mode</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#12151A] border border-[#262C36] rounded-md">
                <button
                  type="button"
                  onClick={() => setMode('strict')}
                  className={`py-2 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'strict'
                      ? 'bg-[#1E232B] text-[#F1F3F5]'
                      : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                  }`}
                >
                  Strict Block (Scheduled)
                </button>
                <button
                  type="button"
                  onClick={() => setMode('limit')}
                  className={`py-2 px-3 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'limit'
                      ? 'bg-[#1E232B] text-[#F1F3F5]'
                      : 'text-[#8E98A8] hover:text-[#F1F3F5]'
                  }`}
                >
                  Limit Block (Quota & Sessions)
                </button>
              </div>
            </div>

            {mode === 'strict' ? (
              <div className="space-y-4 bg-[#12151A] border border-[#262C36] rounded-md p-4">
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alwaysOn}
                    onChange={(e) => setAlwaysOn(e.target.checked)}
                    className="w-4 h-4 accent-[#F59E0B] rounded"
                  />
                  <span className="text-xs font-medium text-[#F1F3F5]">
                    Block 24/7 (always enforced while enabled)
                  </span>
                </label>

                {!alwaysOn && (
                  <>
                    <div className="space-y-2">
                      <span className="block text-xs text-[#8E98A8]">Active Days</span>
                      <div className="grid grid-cols-7 gap-1.5">
                        {DAY_LABELS.map((label, idx) => {
                          const active = days.includes(idx);
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => toggleDay(idx)}
                              className={`py-1.5 rounded text-xs font-medium border transition-colors ${
                                active
                                  ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]'
                                  : 'bg-[#171B21] border-[#262C36] text-[#8E98A8] hover:text-[#F1F3F5]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-[#8E98A8]">
                          Time Windows (overnight ranges supported, e.g. 22:00 to 07:00)
                        </span>
                        <button
                          type="button"
                          onClick={addWindow}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#F59E0B] hover:text-[#FBBF24]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Window</span>
                        </button>
                      </div>

                      <div className="space-y-2">
                        {windows.map((win) => (
                          <div key={win.id} className="flex items-center gap-3">
                            <input
                              type="time"
                              value={win.start}
                              onChange={(e) => updateWindow(win.id, 'start', e.target.value)}
                              className="px-3 py-1.5 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                            />
                            <span className="text-xs text-[#646E7D]">to</span>
                            <input
                              type="time"
                              value={win.end}
                              onChange={(e) => updateWindow(win.id, 'end', e.target.value)}
                              className="px-3 py-1.5 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                            />
                            {windows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeWindow(win.id)}
                                className="p-1.5 text-[#646E7D] hover:text-[#EF4444]"
                                aria-label="Remove time window"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-4 bg-[#12151A] border border-[#262C36] rounded-md p-4">
                <p className="text-xs text-[#8E98A8] leading-relaxed">
                  Limit blocks stay actively enforced by default. Targets are only unblocked after
                  you click <span className="text-[#F1F3F5] font-medium">Start Session</span> and
                  automatically re-lock when the timer expires or you stop early.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="daily-quota"
                      className="block text-xs font-medium text-[#CBD2DC]"
                    >
                      Daily Quota (min)
                    </label>
                    <input
                      id="daily-quota"
                      type="number"
                      min={1}
                      max={1440}
                      value={dailyQuotaMinutes}
                      onChange={(e) => setDailyQuotaMinutes(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono tabular-nums text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="session-length"
                      className="block text-xs font-medium text-[#CBD2DC]"
                    >
                      Session Length (min)
                    </label>
                    <input
                      id="session-length"
                      type="number"
                      min={1}
                      max={720}
                      value={sessionDurationMinutes}
                      onChange={(e) => setSessionDurationMinutes(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono tabular-nums text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="max-sessions"
                      className="block text-xs font-medium text-[#CBD2DC]"
                    >
                      Max Sessions / Day
                    </label>
                    <input
                      id="max-sessions"
                      type="number"
                      min={1}
                      max={50}
                      value={maxSessionsPerDay}
                      onChange={(e) => setMaxSessionsPerDay(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono tabular-nums text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-[#262C36] flex flex-wrap items-center justify-between gap-4">
                  <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={spacingEnabled}
                      onChange={(e) => setSpacingEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#F59E0B] rounded"
                    />
                    <span className="text-xs font-medium text-[#F1F3F5]">
                      Enforce cooldown spacing between sessions
                    </span>
                  </label>

                  {spacingEnabled && (
                    <div className="flex items-center gap-2">
                      <label htmlFor="spacing-min" className="text-xs text-[#8E98A8]">
                        Wait
                      </label>
                      <input
                        id="spacing-min"
                        type="number"
                        min={1}
                        max={720}
                        value={spacingMinutes}
                        onChange={(e) => setSpacingMinutes(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono tabular-nums text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                      />
                      <span className="text-xs text-[#8E98A8]">min after each session</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {submitError && (
            <div className="px-3.5 py-2.5 rounded bg-[#EF4444]/10 border border-[#EF4444]/40 text-xs text-[#FCA5A5]">
              {submitError}
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-4 border-t border-[#262C36] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#CBD2DC] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving...' : initialBlock ? 'Save Changes' : 'Create Block'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
