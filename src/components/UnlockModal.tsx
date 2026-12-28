import { Clock, KeyRound, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatDurationCompact } from '../../shared/engine';
import type { PublicLockState } from '../../shared/types';
import { getClientBridge } from '../lib/clientBridge';

interface UnlockModalProps {
  lock: PublicLockState;
  nowMs: number;
  wasRestartedByBlur?: boolean;
  onClose: () => void;
  onUnlocked: () => void;
}

export function UnlockModal({
  lock,
  nowMs,
  wasRestartedByBlur = false,
  onClose,
  onUnlocked,
}: UnlockModalProps) {
  const [pinInput, setPinInput] = useState('');
  const [challengePhrase, setChallengePhrase] = useState<string | null>(null);
  const [phraseInput, setPhraseInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadPassphrase = useCallback(async () => {
    setError(null);
    setPhraseInput('');
    const res = await getClientBridge().generatePassphraseChallenge();
    if (res.ok && res.data?.passphrase) {
      setChallengePhrase(res.data.passphrase);
    } else {
      setError(res.error ?? 'Unable to generate passphrase challenge.');
    }
  }, []);

  useEffect(() => {
    if (lock.method === 'passphrase') {
      void loadPassphrase();
    }
  }, [lock.method, loadPassphrase]);

  useEffect(() => {
    if (!lock.isLocked) {
      onUnlocked();
    }
  }, [lock.isLocked, onUnlocked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const remainingDelaySec =
    lock.pendingUnlockAt && lock.pendingUnlockAt > nowMs
      ? Math.ceil((lock.pendingUnlockAt - nowMs) / 1000)
      : 0;

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await getClientBridge().verifyUnlock({ pin: pinInput });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? 'Incorrect PIN code.');
      setPinInput('');
      return;
    }
    onUnlocked();
  };

  const handlePassphraseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await getClientBridge().verifyUnlock({ passphrase: phraseInput });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? 'Passphrase did not match.');
      return;
    }
    onUnlocked();
  };

  const handleStartDelay = async () => {
    setError(null);
    setSubmitting(true);
    const res = await getClientBridge().startDelayUnlock();
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not start unlock delay timer.');
    }
  };

  const handleCancelDelay = async () => {
    setError(null);
    await getClientBridge().cancelDelayUnlock();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
    >
      <div className="w-full max-w-md bg-[#171B21] border border-[#343C49] rounded-md overflow-hidden">
        <div className="px-5 py-4 border-b border-[#262C36] flex items-center justify-between">
          <div className="flex items-center gap-2">
            {lock.method === 'pin' && <KeyRound className="w-4 h-4 text-[#F59E0B]" />}
            {lock.method === 'passphrase' && <ShieldAlert className="w-4 h-4 text-[#F59E0B]" />}
            {lock.method === 'delay' && <Clock className="w-4 h-4 text-[#F59E0B]" />}
            <h2 id="unlock-modal-title" className="font-display font-semibold text-sm text-[#F1F3F5]">
              Unlock Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close unlock dialog"
            className="p-1 rounded text-[#8E98A8] hover:text-[#F1F3F5] hover:bg-[#1E232B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {lock.method === 'pin' && (
            <form onSubmit={handlePinSubmit} className="space-y-4">
              <p className="text-xs text-[#8E98A8] leading-relaxed">
                Enter your PIN code to unlock block configuration for {lock.unlockDurationMinutes}{' '}
                minutes.
              </p>

              <input
                type="password"
                inputMode="numeric"
                autoFocus
                maxLength={8}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter PIN"
                className="w-full px-4 py-3 rounded-md bg-[#12151A] border border-[#262C36] text-center text-lg font-mono tracking-[0.35em] text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
              />

              {error && <p className="text-xs text-[#EF4444]">{error}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] text-[#CBD2DC] hover:bg-[#262C36]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || pinInput.length < 4}
                  className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] disabled:opacity-40"
                >
                  {submitting ? 'Verifying...' : 'Unlock'}
                </button>
              </div>
            </form>
          )}

          {lock.method === 'passphrase' && (
            <form onSubmit={handlePassphraseSubmit} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-[#8E98A8]">
                  Type the exact passphrase below. Clipboard paste is disabled.
                </p>
                <button
                  type="button"
                  onClick={loadPassphrase}
                  aria-label="Generate new passphrase"
                  className="p-1.5 rounded text-[#8E98A8] hover:text-[#F59E0B] hover:bg-[#1E232B] shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>

              {challengePhrase && (
                <div
                  className="p-3.5 rounded-md bg-[#12151A] border border-[#262C36] font-mono text-sm leading-6 break-all select-none tracking-wide"
                  onCopy={(e) => e.preventDefault()}
                >
                  {challengePhrase.split('').map((char, i) => {
                    const typed = phraseInput[i];
                    const cls =
                      typed === undefined
                        ? 'text-[#CBD2DC]'
                        : typed === char
                          ? 'text-[#22C55E]'
                          : 'text-[#EF4444] underline';
                    return (
                      <span key={i} className={cls}>
                        {char}
                      </span>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1.5">
                <input
                  type="text"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  value={phraseInput}
                  onChange={(e) => setPhraseInput(e.target.value)}
                  onPaste={(e) => e.preventDefault()}
                  onDrop={(e) => e.preventDefault()}
                  placeholder="Type passphrase verbatim..."
                  className="w-full px-3 py-2.5 rounded-md bg-[#12151A] border border-[#262C36] text-xs font-mono text-[#F1F3F5] focus:border-[#F59E0B] focus:outline-none"
                />
                <div className="flex justify-between text-xs text-[#646E7D] font-mono tabular-nums">
                  <span>Case-sensitive</span>
                  <span>
                    {phraseInput.length} / {challengePhrase?.length ?? lock.passphraseLength}
                  </span>
                </div>
              </div>

              {error && <p className="text-xs text-[#EF4444]">{error}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] text-[#CBD2DC] hover:bg-[#262C36]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !challengePhrase || phraseInput.length === 0}
                  className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] disabled:opacity-40"
                >
                  {submitting ? 'Verifying...' : 'Unlock'}
                </button>
              </div>
            </form>
          )}

          {lock.method === 'delay' && (
            <div className="space-y-4">
              {remainingDelaySec > 0 ? (
                <>
                  <p className="text-xs text-[#8E98A8] leading-relaxed">
                    Keep Ironclad focused for the full countdown. Tabbing out or minimizing the app
                    restarts the timer. Settings will open for {lock.unlockDurationMinutes} minutes
                    when it reaches zero.
                  </p>
                  <div className="py-6 px-4 rounded-md bg-[#12151A] border border-[#262C36] text-center space-y-1.5">
                    <div className="text-xs text-[#8E98A8]">Time remaining</div>
                    <div className="text-3xl font-mono font-semibold tabular-nums text-[#F59E0B]">
                      {formatDurationCompact(remainingDelaySec)}
                    </div>
                    {wasRestartedByBlur && (
                      <div className="pt-1 text-xs text-[#FCA5A5]">
                        Timer restarted because Ironclad lost focus.
                      </div>
                    )}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleCancelDelay}
                      className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#EF4444]"
                    >
                      Cancel Unlock Request
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5]"
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-[#8E98A8] leading-relaxed">
                    Unlocking settings requires waiting{' '}
                    <span className="text-[#F1F3F5] font-mono tabular-nums">
                      {lock.delayMinutes} minutes
                    </span>
                    . Keep Ironclad focused for the entire countdown — tabbing out or minimizing
                    restarts the timer from the beginning.
                  </p>
                  {error && <p className="text-xs text-[#EF4444]">{error}</p>}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] text-[#CBD2DC] hover:bg-[#262C36]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleStartDelay}
                      className="px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] disabled:opacity-40"
                    >
                      Start {lock.delayMinutes}-Minute Countdown
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
