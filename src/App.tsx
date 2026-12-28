import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluateEnforcement } from '../shared/engine';
import type {
  AppStateSnapshot,
  BlockRule,
  LockUpdatePayload,
  SystemConfig,
} from '../shared/types';
import { BlockEditorModal } from './components/BlockEditorModal';
import { BlocksView } from './components/BlocksView';
import { SettingsLockView } from './components/SettingsLockView';
import { type NavSection, Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { UnlockModal } from './components/UnlockModal';
import { WindowsSetupView } from './components/WindowsSetupView';
import { getClientBridge } from './lib/clientBridge';

export default function App() {
  const bridge = useMemo(() => getClientBridge(), []);
  const [snapshot, setSnapshot] = useState<AppStateSnapshot | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('blocks');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [editorState, setEditorState] = useState<{ open: boolean; block: BlockRule | null }>({
    open: false,
    block: null,
  });
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [delayRestartedByBlur, setDelayRestartedByBlur] = useState(false);
  const tabbedOutWhilePendingRef = useRef(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshState = useCallback(async () => {
    const next = await bridge.getState();
    setSnapshot(next);
  }, [bridge]);

  useEffect(() => {
    void refreshState();
    const unsubscribe = bridge.onStateChange((next) => {
      setSnapshot(next);
    });
    return () => unsubscribe();
  }, [bridge, refreshState]);

  const isDelayUnlockPending = Boolean(
    snapshot &&
      snapshot.lock.enabled &&
      snapshot.lock.isLocked &&
      snapshot.lock.method === 'delay' &&
      snapshot.lock.pendingUnlockAt !== null,
  );

  // Clear the "restarted by blur" notice once no delayed unlock is pending
  useEffect(() => {
    if (!isDelayUnlockPending) {
      setDelayRestartedByBlur(false);
      tabbedOutWhilePendingRef.current = false;
    }
  }, [isDelayUnlockPending]);

  // Restart delayed unlock timer whenever the user tabs out of or minimizes Ironclad
  useEffect(() => {
    if (!isDelayUnlockPending) return;

    const triggerRestart = async (notify: boolean) => {
      const res = await bridge.restartDelayUnlock();
      if (res.ok && res.data) {
        setSnapshot(res.data);
        setNowMs(Date.now());
      }
      if (notify) {
        setDelayRestartedByBlur(true);
        showToast('err', 'Delayed unlock timer restarted because you tabbed out.');
      }
    };

    const handleBlur = () => {
      tabbedOutWhilePendingRef.current = true;
      void triggerRestart(true);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        tabbedOutWhilePendingRef.current = true;
        void triggerRestart(true);
      } else if (tabbedOutWhilePendingRef.current) {
        tabbedOutWhilePendingRef.current = false;
        void triggerRestart(true);
      }
    };

    const handleFocus = () => {
      if (tabbedOutWhilePendingRef.current) {
        tabbedOutWhilePendingRef.current = false;
        void triggerRestart(true);
      }
    };

    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isDelayUnlockPending, bridge, showToast]);

  // 1-second clock tick for live session timers, cooldown timers, and delay unlock countdowns
  useEffect(() => {
    const interval = setInterval(() => {
      const current = Date.now();
      setNowMs(current);

      if (snapshot) {
        // Keep restarting the delay timer while unfocused so it never ticks down in the background
        if (isDelayUnlockPending && (!document.hasFocus() || document.hidden)) {
          tabbedOutWhilePendingRef.current = true;
          void bridge.restartDelayUnlock().then((res) => {
            if (res.ok && res.data) {
              setSnapshot(res.data);
            }
          });
          return;
        }

        // Trigger authoritative state reconciliation if a timer just crossed its boundary
        const needsReconcile =
          (snapshot.lock.unlockedUntil !== null && current >= snapshot.lock.unlockedUntil) ||
          (snapshot.lock.pendingUnlockAt !== null && current >= snapshot.lock.pendingUnlockAt) ||
          Object.values(snapshot.limitStates).some(
            (st) =>
              (st.activeSession && current >= st.activeSession.endsAt) ||
              (st.cooldownUntil !== null && current >= st.cooldownUntil),
          );
        if (needsReconcile) {
          void refreshState();
        }
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [snapshot, isDelayUnlockPending, bridge, refreshState]);

  const enforcementSummary = useMemo(() => {
    if (!snapshot) {
      return {
        activeBlockedDomains: [],
        activeBlockedApps: [],
        activeBlockCount: 0,
        activeSessionCount: 0,
        blockStatuses: {},
      };
    }
    return evaluateEnforcement(snapshot.blocks, snapshot.limitStates, nowMs);
  }, [snapshot, nowMs]);

  const handleOpenCreate = () => {
    setEditorState({ open: true, block: null });
  };

  const handleSaveBlock = async (
    block: Omit<BlockRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => {
    const res = await bridge.saveBlock(block);
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', block.id ? 'Block updated.' : 'Block created.');
    }
    return { ok: res.ok, error: res.error };
  };

  const handleDeleteBlock = async (block: BlockRule) => {
    const res = await bridge.deleteBlock(block.id);
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', `Deleted "${block.name}".`);
    } else if (res.error) {
      showToast('err', res.error);
    }
  };

  const handleToggleBlock = async (block: BlockRule, enabled: boolean) => {
    const res = await bridge.toggleBlock(block.id, enabled);
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', `${block.name} ${enabled ? 'enabled' : 'disabled'}.`);
    } else if (res.error) {
      showToast('err', res.error);
    }
  };

  const handleStartSession = async (blockId: string) => {
    const res = await bridge.startSession(blockId);
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', 'Timed session started. Targets temporarily unblocked.');
    } else if (res.error) {
      showToast('err', res.error);
    }
  };

  const handleStopSession = async (blockId: string) => {
    const res = await bridge.stopSession(blockId);
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', 'Session stopped. Blocking re-engaged.');
    } else if (res.error) {
      showToast('err', res.error);
    }
  };

  const handleUpdateLock = async (payload: LockUpdatePayload) => {
    const res = await bridge.updateLockConfig(payload);
    if (res.ok && res.data) {
      setSnapshot(res.data);
    }
    return { ok: res.ok, error: res.error };
  };

  const handleLockNow = async () => {
    const res = await bridge.lockNow();
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', 'Settings locked.');
    }
  };

  const handleCancelDelay = async () => {
    const res = await bridge.cancelDelayUnlock();
    if (res.ok && res.data) {
      setSnapshot(res.data);
      showToast('ok', 'Delayed unlock request cancelled.');
    }
  };

  const handleUpdateSystem = async (partial: Partial<SystemConfig>) => {
    const res = await bridge.updateSystemConfig(partial);
    if (res.ok && res.data) {
      setSnapshot(res.data);
    }
    return { ok: res.ok, error: res.error };
  };

  const handleForceSync = async () => {
    const res = await bridge.forceSync();
    if (res.data) {
      setSnapshot(res.data);
    }
    return { ok: res.ok, error: res.error };
  };

  if (!snapshot) {
    return (
      <div className="h-screen w-screen bg-[#0D0F12] flex items-center justify-center text-xs text-[#8E98A8]">
        Loading Ironclad configuration...
      </div>
    );
  }

  return (
    <div className="h-screen w-screen bg-[#0D0F12] text-[#F1F3F5] flex overflow-hidden">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        activeBlockCount={enforcementSummary.activeBlockCount}
        enforcementMethod={snapshot.system.enforcementMethod}
        lock={snapshot.lock}
        runtime={snapshot.runtime}
        nowMs={nowMs}
        onOpenUnlock={() => setUnlockModalOpen(true)}
        onLockNow={handleLockNow}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopBar
          activeSection={activeSection}
          isLocked={snapshot.lock.isLocked}
          onCreateBlock={handleOpenCreate}
          onOpenUnlock={() => setUnlockModalOpen(true)}
        />

        <main className="flex-1 overflow-y-auto">
          {activeSection === 'blocks' && (
            <BlocksView
              blocks={snapshot.blocks}
              summary={enforcementSummary}
              isLocked={snapshot.lock.isLocked}
              system={snapshot.system}
              runtime={snapshot.runtime}
              onCreateBlock={handleOpenCreate}
              onEditBlock={(block) => setEditorState({ open: true, block })}
              onDeleteBlock={handleDeleteBlock}
              onToggleBlock={handleToggleBlock}
              onStartSession={handleStartSession}
              onStopSession={handleStopSession}
              onNavigateWindowsSetup={() => setActiveSection('windows')}
              onOpenUnlock={() => setUnlockModalOpen(true)}
            />
          )}

          {activeSection === 'lock' && (
            <SettingsLockView
              lock={snapshot.lock}
              nowMs={nowMs}
              onUpdateLock={handleUpdateLock}
              onOpenUnlock={() => setUnlockModalOpen(true)}
              onLockNow={handleLockNow}
              onCancelDelay={handleCancelDelay}
            />
          )}

          {activeSection === 'windows' && (
            <WindowsSetupView
              system={snapshot.system}
              runtime={snapshot.runtime}
              summary={enforcementSummary}
              isLocked={snapshot.lock.isLocked}
              onUpdateSystem={handleUpdateSystem}
              onForceSync={handleForceSync}
              onOpenUnlock={() => setUnlockModalOpen(true)}
            />
          )}
        </main>
      </div>

      {editorState.open && (
        <BlockEditorModal
          initialBlock={editorState.block}
          isElectron={snapshot.runtime.isElectron}
          onClose={() => setEditorState({ open: false, block: null })}
          onSave={handleSaveBlock}
        />
      )}

      {unlockModalOpen && snapshot.lock.isLocked && (
        <UnlockModal
          lock={snapshot.lock}
          nowMs={nowMs}
          wasRestartedByBlur={delayRestartedByBlur}
          onClose={() => setUnlockModalOpen(false)}
          onUnlocked={() => {
            setUnlockModalOpen(false);
            void refreshState();
            showToast('ok', `Settings unlocked for ${snapshot.lock.unlockDurationMinutes} minutes.`);
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-md text-xs font-medium border shadow-lg ${
            toast.type === 'ok'
              ? 'bg-[#171B21] border-[#343C49] text-[#F1F3F5]'
              : 'bg-[#171B21] border-[#EF4444]/60 text-[#FCA5A5]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
