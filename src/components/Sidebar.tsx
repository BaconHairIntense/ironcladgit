import { Lock, Shield, Terminal, Unlock } from 'lucide-react';
import { formatDurationCompact } from '../../shared/engine';
import type { EnforcementMethod, PublicLockState, RuntimeStatus } from '../../shared/types';

export type NavSection = 'blocks' | 'lock' | 'windows';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  activeBlockCount: number;
  enforcementMethod: EnforcementMethod;
  lock: PublicLockState;
  runtime: RuntimeStatus;
  nowMs: number;
  onOpenUnlock: () => void;
  onLockNow: () => void;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  activeBlockCount,
  enforcementMethod,
  lock,
  runtime,
  nowMs,
  onOpenUnlock,
  onLockNow,
}: SidebarProps) {
  const navItems: Array<{ id: NavSection; label: string; icon: typeof Shield; meta?: string }> = [
    {
      id: 'blocks',
      label: 'Blocks',
      icon: Shield,
      meta: activeBlockCount > 0 ? String(activeBlockCount) : undefined,
    },
    {
      id: 'lock',
      label: 'Settings Lock',
      icon: lock.isLocked ? Lock : Unlock,
      meta: lock.enabled ? (lock.isLocked ? 'Locked' : 'Open') : undefined,
    },
    {
      id: 'windows',
      label: 'Windows Setup',
      icon: Terminal,
    },
  ];

  const remainingUnlockSec =
    lock.unlockedUntil && lock.unlockedUntil > nowMs
      ? Math.ceil((lock.unlockedUntil - nowMs) / 1000)
      : 0;

  const remainingDelaySec =
    lock.pendingUnlockAt && lock.pendingUnlockAt > nowMs
      ? Math.ceil((lock.pendingUnlockAt - nowMs) / 1000)
      : 0;

  return (
    <aside className="w-[240px] shrink-0 bg-[#12151A] border-r border-[#262C36] flex flex-col justify-between select-none">
      <div>
        {/* Brand mark */}
        <div className="h-14 px-5 flex items-center border-b border-[#262C36]">
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-[5px] bg-[#1E232B] border border-[#343C49] flex items-center justify-center shrink-0">
              <div className="w-2.5 h-2.5 rounded-[2px] bg-[#F59E0B]" />
            </div>
            <span className="font-display font-semibold text-[16px] tracking-tight text-[#F1F3F5] whitespace-nowrap">
              Ironclad
            </span>
          </div>
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                  isActive
                    ? 'bg-[#1E232B] text-[#F1F3F5]'
                    : 'text-[#8E98A8] hover:text-[#F1F3F5] hover:bg-[#171B21]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-[#F59E0B]' : 'text-[#646E7D]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.meta && (
                  <span className="text-xs font-mono tabular-nums text-[#8E98A8]">
                    {item.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom lock & runtime context */}
      <div className="p-4 border-t border-[#262C36] space-y-3">
        {lock.enabled && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8E98A8]">Protection</span>
              <span
                className={`font-medium ${
                  lock.isLocked ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                }`}
              >
                {lock.isLocked ? 'Locked' : 'Unlocked'}
              </span>
            </div>

            {remainingUnlockSec > 0 && (
              <div className="flex items-center justify-between text-xs text-[#8E98A8]">
                <span>Auto-locks in</span>
                <span className="font-mono tabular-nums text-[#F1F3F5]">
                  {formatDurationCompact(remainingUnlockSec)}
                </span>
              </div>
            )}

            {lock.isLocked && remainingDelaySec > 0 && (
              <div className="flex items-center justify-between text-xs text-[#8E98A8]">
                <span>Delay unlock</span>
                <span className="font-mono tabular-nums text-[#F59E0B]">
                  {formatDurationCompact(remainingDelaySec)}
                </span>
              </div>
            )}

            {lock.isLocked ? (
              <button
                type="button"
                onClick={onOpenUnlock}
                className="w-full py-2 px-3 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5] border border-[#343C49] transition-colors whitespace-nowrap"
              >
                Unlock Settings
              </button>
            ) : (
              <button
                type="button"
                onClick={onLockNow}
                className="w-full py-2 px-3 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F59E0B] border border-[#343C49] transition-colors whitespace-nowrap"
              >
                Lock Immediately
              </button>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-[#262C36] space-y-1 text-xs text-[#646E7D]">
          <div className="flex items-center justify-between">
            <span>Method</span>
            <span className="text-[#CBD2DC]">
              {enforcementMethod === 'overlay'
                ? 'Blackout Overlay'
                : enforcementMethod === 'both'
                  ? 'Overlay + System'
                  : 'System Policy'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Runtime</span>
            <span className="text-[#8E98A8]">
              {runtime.isElectron ? 'Windows Electron' : 'UI Preview'}
            </span>
          </div>
          {runtime.isElectron && enforcementMethod !== 'overlay' && (
            <div className="flex items-center justify-between">
              <span>Privileges</span>
              <span className={runtime.isAdmin ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                {runtime.isAdmin ? 'Administrator' : 'Standard User'}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>Version</span>
            <span className="font-mono tabular-nums text-[#8E98A8]">
              v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0'}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
