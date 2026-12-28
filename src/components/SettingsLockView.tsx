import { Clock, KeyRound, Lock, ShieldAlert, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDurationCompact } from '../../shared/engine';
import type { LockMethod, LockUpdatePayload, PublicLockState } from '../../shared/types';

interface SettingsLockViewProps {
  lock: PublicLockState;
  nowMs: number;
  onUpdateLock: (payload: LockUpdatePayload) => Promise<{ ok: boolean; error?: string }>;
  onOpenUnlock: () => void;
  onLockNow: () => void;
  onCancelDelay: () => void;
}

const DELAY_PRESETS = [
  { label: '5 min', minutes: 5 },
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '4 hours', minutes: 240 },
  { label: '24 hours', minutes: 1440 },
];

export function SettingsLockView({
  lock,
  nowMs,
  onUpdateLock,
  onOpenUnlock,
  onLockNow,
  onCancelDelay,
}: SettingsLockViewProps) {
  const [enabled, setEnabled] = useState(lock.enabled);
  const [method, setMethod] = useState<LockMethod>(lock.method);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [passphraseLength, setPassphraseLength] = useState(lock.passphraseLength);
  const [delayMinutes, setDelayMinutes] = useState(lock.delayMinutes);
  const [unlockDurationMinutes, setUnlockDurationMinutes] = useState(lock.unlockDurationMinutes);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(lock.enabled);
    setMethod(lock.method);
    setPassphraseLength(lock.passphraseLength);
    setDelayMinutes(lock.delayMinutes);
    setUnlockDurationMinutes(lock.unlockDurationMinutes);
  }, [
    lock.enabled,
    lock.method,
    lock.passphraseLength,
    lock.delayMinutes,
    lock.unlockDurationMinutes,
  ]);

  const remainingUnlockSec =
    lock.unlockedUntil && lock.unlockedUntil > nowMs
      ? Math.ceil((lock.unlockedUntil - nowMs) / 1000)
      : 0;

  const remainingDelaySec =
    lock.pendingUnlockAt && lock.pendingUnlockAt > nowMs
      ? Math.ceil((lock.pendingUnlockAt - nowMs) / 1000)
      : 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (lock.isLocked) {
      onOpenUnlock();
      return;
    }

    if (enabled && method === 'pin') {
      if (pin || !lock.hasPinConfigured) {
        if (!/^\d{4,8}$/.test(pin)) {
          setFeedback({ type: 'error', text: 'Enter a numeric PIN between 4 and 8 digits.' });
          return;
        }
        if (pin !== confirmPin) {
          setFeedback({ type: 'error', text: 'PIN confirmation does not match.' });
          return;
        }
      }
    }

    setSaving(true);
    const res = await onUpdateLock({
      enabled,
      method,
      newPin: pin || undefined,
      passphraseLength,
      delayMinutes,
      unlockDurationMinutes,
    });
    setSaving(false);

    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error ?? 'Failed to save lock configuration.' });
      return;
    }

    setPin('');
    setConfirmPin('');
    setFeedback({
      type: 'success',
      text: enabled
        ? 'Settings Lock armed. Editing, pausing, or deleting existing blocks now requires verification (adding new blocks remains allowed).'
        : 'Settings Lock disabled.',
    });
  };

  return (
    <div className="max-w-[920px] mx-auto px-6 py-6 space-y-6">
      {/* Current Protection Status */}
      <section className="bg-[#171B21] border border-[#262C36] rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            {lock.isLocked ? (
              <Lock className="w-4 h-4 text-[#F59E0B]" />
            ) : (
              <Unlock className="w-4 h-4 text-[#22C55E]" />
            )}
            <h2 className="font-display font-semibold text-base text-[#F1F3F5]">
              {!lock.enabled
                ? 'Settings Lock Disabled'
                : lock.isLocked
                  ? 'Settings Lock Armed'
                  : 'Settings Temporarily Unlocked'}
            </h2>
          </div>

          <p className="text-xs text-[#8E98A8]">
            {!lock.enabled
              ? 'Anyone with access to this desktop can add, edit, pause, or delete blocks.'
              : lock.isLocked
                ? `Protected via ${
                    lock.method === 'pin'
                      ? 'Strict PIN Code'
                      : lock.method === 'passphrase'
                        ? `Randomized ${lock.passphraseLength}-char Passphrase`
                        : `${lock.delayMinutes}-minute Delayed Unlock Timer`
                  }. Editing or deleting existing blocks and quitting from tray are restricted — adding new blocks is still allowed.`
                : `Configuration is open for ${formatDurationCompact(remainingUnlockSec)} before re-locking automatically.`}
          </p>

          {lock.isLocked && remainingDelaySec > 0 && (
            <div className="pt-1 flex items-center gap-3 text-xs">
              <span className="text-[#F59E0B] font-mono tabular-nums">
                Unlock countdown active: {formatDurationCompact(remainingDelaySec)} remaining
              </span>
              <button
                type="button"
                onClick={onCancelDelay}
                className="text-[#8E98A8] hover:text-[#F1F3F5] underline underline-offset-2"
              >
                Cancel Request
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {lock.enabled && lock.isLocked && (
            <button
              type="button"
              onClick={onOpenUnlock}
              className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] transition-colors whitespace-nowrap"
            >
              {remainingDelaySec > 0 ? 'View Unlock Timer' : 'Unlock Settings'}
            </button>
          )}

          {lock.enabled && !lock.isLocked && (
            <button
              type="button"
              onClick={onLockNow}
              className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F59E0B] border border-[#343C49] transition-colors whitespace-nowrap"
            >
              Lock Immediately
            </button>
          )}
        </div>
      </section>

      {/* Configuration Form */}
      <form
        onSubmit={handleSave}
        className="bg-[#171B21] border border-[#262C36] rounded-md divide-y divide-[#262C36]"
      >
        {/* Enable Toggle */}
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#F1F3F5]">Require Lock to Modify Blocks</h3>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Prevents impulsive pausing, editing, or deleting existing blocks, or changing Windows
              enforcement settings. Adding new blocks stays enabled.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={lock.isLocked}
            onClick={() => setEnabled((v) => !v)}
            className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-colors ${
              enabled
                ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60'
                : 'bg-[#12151A] border-[#343C49]'
            } ${lock.isLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                enabled ? 'translate-x-6 bg-[#F59E0B]' : 'translate-x-1 bg-[#646E7D]'
              }`}
            />
          </button>
        </div>

        {/* Protection Method Selection */}
        <div className={`p-5 space-y-4 ${lock.isLocked ? 'opacity-60 pointer-events-none' : ''}`}>
          <div>
            <h3 className="text-sm font-semibold text-[#F1F3F5]">Unlock Challenge Method</h3>
            <p className="text-xs text-[#8E98A8] mt-0.5">
              Choose how Ironclad verifies unlock attempts when Settings Lock is armed.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'pin' as const,
                  title: 'Strict PIN Code',
                  desc: '4–8 digit numeric code stored salted and hashed locally.',
                  icon: KeyRound,
                },
                {
                  id: 'passphrase' as const,
                  title: 'Randomized Passphrase',
                  desc: 'Must manually type a fresh random high-entropy string (paste disabled).',
                  icon: ShieldAlert,
                },
                {
                  id: 'delay' as const,
                  title: 'Delayed Unlock Timer',
                  desc: 'Must keep Ironclad focused for the full countdown — tabbing out restarts it.',
                  icon: Clock,
                },
              ]
            ).map((opt) => {
              const Icon = opt.icon;
              const selected = method === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMethod(opt.id)}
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
                      {selected ? 'Selected' : 'Select'}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[#F1F3F5]">{opt.title}</div>
                  <p className="text-xs text-[#8E98A8] leading-relaxed">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Method-specific parameters */}
          {method === 'pin' && (
            <div className="p-4 rounded-md bg-[#12151A] border border-[#262C36] grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="lock-pin" className="block text-xs font-medium text-[#CBD2DC]">
                  {lock.hasPinConfigured ? 'New PIN (leave blank to keep current)' : 'Set 4–8 Digit PIN'}
                </label>
                <input
                  id="lock-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••••"
                  className="w-full px-3 py-2 rounded bg-[#171B21] border border-[#262C36] text-sm font-mono tracking-widest text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="lock-pin-confirm" className="block text-xs font-medium text-[#CBD2DC]">
                  Confirm PIN
                </label>
                <input
                  id="lock-pin-confirm"
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••••"
                  className="w-full px-3 py-2 rounded bg-[#171B21] border border-[#262C36] text-sm font-mono tracking-widest text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
            </div>
          )}

          {method === 'passphrase' && (
            <div className="p-4 rounded-md bg-[#12151A] border border-[#262C36] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="passphrase-len" className="font-medium text-[#CBD2DC]">
                  Passphrase Length
                </label>
                <span className="font-mono tabular-nums text-[#F59E0B]">
                  {passphraseLength} characters
                </span>
              </div>
              <input
                id="passphrase-len"
                type="range"
                min={16}
                max={64}
                step={4}
                value={passphraseLength}
                onChange={(e) => setPassphraseLength(Number(e.target.value))}
                className="w-full accent-[#F59E0B]"
              />
              <p className="text-xs text-[#8E98A8]">
                Every unlock attempt generates a fresh cryptographically random string that must be
                typed verbatim with clipboard paste disabled.
              </p>
            </div>
          )}

          {method === 'delay' && (
            <div className="p-4 rounded-md bg-[#12151A] border border-[#262C36] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#CBD2DC]">Mandatory Wait Time</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={delayMinutes}
                    onChange={(e) => setDelayMinutes(Math.max(1, Number(e.target.value) || 1))}
                    className="w-20 px-2.5 py-1 rounded bg-[#171B21] border border-[#262C36] text-xs font-mono tabular-nums text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                  />
                  <span className="text-xs text-[#8E98A8]">minutes</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {DELAY_PRESETS.map((preset) => (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => setDelayMinutes(preset.minutes)}
                    className={`px-3 py-1.5 rounded text-xs font-medium border transition-colors ${
                      delayMinutes === preset.minutes
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]'
                        : 'bg-[#171B21] border-[#262C36] text-[#8E98A8] hover:text-[#F1F3F5]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-[#8E98A8]">
                Ironclad must stay focused for the entire waiting period. Tabbing out, minimizing,
                or closing the window automatically restarts the countdown.
              </p>
            </div>
          )}

          {/* Auto re-lock duration */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-[#CBD2DC]">Temporary Unlock Window</span>
              <p className="text-xs text-[#646E7D]">
                Settings automatically re-lock after this duration once unlocked.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {[2, 5, 15, 30].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setUnlockDurationMinutes(mins)}
                  className={`px-3 py-1.5 rounded text-xs font-mono tabular-nums border transition-colors ${
                    unlockDurationMinutes === mins
                      ? 'bg-[#1E232B] border-[#F59E0B] text-[#F59E0B]'
                      : 'bg-[#12151A] border-[#262C36] text-[#8E98A8] hover:text-[#F1F3F5]'
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs">
            {feedback && (
              <span className={feedback.type === 'error' ? 'text-[#EF4444]' : 'text-[#22C55E]'}>
                {feedback.text}
              </span>
            )}
            {!feedback && lock.isLocked && (
              <span className="text-[#8E98A8]">
                Unlock settings above to modify or disable Settings Lock.
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={saving || lock.isLocked}
            className="px-5 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {saving ? 'Saving...' : enabled ? 'Save & Arm Lock' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
