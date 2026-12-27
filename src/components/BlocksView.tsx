import {
  ChevronDown,
  ChevronRight,
  Clock,
  Globe,
  Monitor,
  Pencil,
  Play,
  Search,
  Shield,
  Square,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatDurationCompact,
  formatMinutesHuman,
  formatScheduleSummary,
} from '../../shared/engine';
import type {
  BlockRule,
  EnforcementSummary,
  EvaluatedBlockStatus,
  RuntimeStatus,
  SystemConfig,
} from '../../shared/types';

type FilterMode = 'all' | 'strict' | 'limit' | 'active';

interface BlocksViewProps {
  blocks: BlockRule[];
  summary: EnforcementSummary;
  isLocked: boolean;
  system: SystemConfig;
  runtime: RuntimeStatus;
  onCreateBlock: () => void;
  onEditBlock: (block: BlockRule) => void;
  onDeleteBlock: (block: BlockRule) => void;
  onToggleBlock: (block: BlockRule, enabled: boolean) => void;
  onStartSession: (blockId: string) => void;
  onStopSession: (blockId: string) => void;
  onNavigateWindowsSetup: () => void;
  onOpenUnlock: () => void;
}

function getStatusColor(status: EvaluatedBlockStatus): string {
  switch (status.stateLabel) {
    case 'Blocked':
    case 'Quota Exhausted':
      return 'text-[#EF4444]';
    case 'Session Active':
      return 'text-[#22C55E]';
    case 'Cooldown':
      return 'text-[#F59E0B]';
    case 'Scheduled':
      return 'text-[#8E98A8]';
    case 'Disabled':
    default:
      return 'text-[#646E7D]';
  }
}

export function BlocksView({
  blocks,
  summary,
  isLocked,
  system,
  runtime,
  onCreateBlock,
  onEditBlock,
  onDeleteBlock,
  onToggleBlock,
  onStartSession,
  onStopSession,
  onNavigateWindowsSetup,
  onOpenUnlock,
}: BlocksViewProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return blocks.filter((block) => {
      const status = summary.blockStatuses[block.id];
      if (filter === 'strict' && block.mode !== 'strict') return false;
      if (filter === 'limit' && block.mode !== 'limit') return false;
      if (filter === 'active' && !status?.isBlockedNow) return false;
      if (!q) return true;
      return (
        block.name.toLowerCase().includes(q) ||
        block.websites.some((w) => w.toLowerCase().includes(q)) ||
        block.apps.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [blocks, filter, searchQuery, summary.blockStatuses]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="max-w-[1120px] mx-auto px-6 py-6 space-y-6">
      {/* Honest runtime notice when viewed in web browser outside Windows Electron */}
      {!runtime.isElectron && (
        <div className="px-4 py-3 rounded-md bg-[#171B21] border border-[#262C36] flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-[#8E98A8] leading-relaxed">
            <span className="font-medium text-[#F1F3F5]">Browser UI Preview</span>
            <span className="mx-2 text-[#343C49]" aria-hidden="true">
              ·
            </span>
            Real Windows Blackout Overlay (UI Automation) and OS hosts/policy enforcement run
            locally inside the Windows Electron desktop app.
          </div>
          <button
            type="button"
            onClick={onNavigateWindowsSetup}
            className="text-xs font-medium text-[#F59E0B] hover:text-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
          >
            Configure Blocking Method
          </button>
        </div>
      )}

      {/* Privilege warning only when System Hosts/Policy mode is enabled without Admin rights */}
      {runtime.isElectron && !runtime.isAdmin && system.enforcementMethod !== 'overlay' && (
        <div className="px-4 py-3 rounded-md bg-[#171B21] border border-[#EF4444]/40 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-[#F1F3F5] leading-relaxed">
            <span className="font-semibold text-[#EF4444]">Administrator Privileges Required</span>
            <span className="mx-2 text-[#343C49]" aria-hidden="true">
              ·
            </span>
            <span className="text-[#8E98A8]">
              System Hosts + Policy mode requires elevation. Switch to Blackout Overlay mode or
              relaunch as Admin.
            </span>
          </div>
          <button
            type="button"
            onClick={onNavigateWindowsSetup}
            className="text-xs font-medium text-[#F59E0B] hover:text-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
          >
            Open Windows Setup
          </button>
        </div>
      )}

      {runtime.lastError && (
        <div className="px-4 py-3 rounded-md bg-[#171B21] border border-[#EF4444]/50 text-xs text-[#FCA5A5]">
          {runtime.lastError}
        </div>
      )}

      {/* Top flat summary bar (single elevation, hairline divided) */}
      <section
        aria-label="Enforcement overview"
        className="grid grid-cols-2 md:grid-cols-4 bg-[#171B21] border border-[#262C36] rounded-md divide-y md:divide-y-0 md:divide-x divide-[#262C36]"
      >
        <div className="px-5 py-4">
          <div className="text-xs text-[#8E98A8]">Active Blocks</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#F1F3F5]">
            {summary.activeBlockCount}
            <span className="text-sm font-normal text-[#646E7D] ml-1.5">/ {blocks.length}</span>
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#8E98A8]">Blocked Websites</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#F1F3F5]">
            {summary.activeBlockedDomains.length}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#8E98A8]">Blocked Windows Apps</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#F1F3F5]">
            {summary.activeBlockedApps.length}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#8E98A8]">Running Limit Sessions</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#22C55E]">
            {summary.activeSessionCount}
          </div>
        </div>
      </section>

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#12151A] border border-[#262C36] rounded-md">
          {(
            [
              ['all', 'All Blocks'],
              ['active', 'Enforced Now'],
              ['strict', 'Strict'],
              ['limit', 'Limit'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                filter === id
                  ? 'bg-[#1E232B] text-[#F1F3F5]'
                  : 'text-[#8E98A8] hover:text-[#F1F3F5]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#646E7D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search blocks, domains, .exe"
            className="w-full pl-9 pr-3 py-2 text-xs rounded-md bg-[#12151A] border border-[#262C36] text-[#F1F3F5] placeholder:text-[#646E7D] focus:border-[#F59E0B] focus:outline-none"
          />
        </div>
      </div>

      {/* Block List or Empty State */}
      {blocks.length === 0 ? (
        <div className="bg-[#171B21] border border-[#262C36] rounded-md px-8 py-14 text-center space-y-4">
          <div className="w-10 h-10 mx-auto rounded-md bg-[#1E232B] border border-[#343C49] flex items-center justify-center">
            <Shield className="w-5 h-5 text-[#F59E0B]" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-base font-semibold text-[#F1F3F5]">No blocks configured yet</h2>
            <p className="text-sm text-[#8E98A8] leading-relaxed">
              Create a Strict schedule block or a Limit session block to enforce website blocking in
              Firefox and terminate distracting Windows desktop executables.
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={isLocked ? onOpenUnlock : onCreateBlock}
              className="px-4 py-2.5 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] transition-colors whitespace-nowrap"
            >
              {isLocked ? 'Unlock Settings to Create Block' : 'Create First Block'}
            </button>
          </div>
        </div>
      ) : filteredBlocks.length === 0 ? (
        <div className="bg-[#171B21] border border-[#262C36] rounded-md px-6 py-10 text-center text-sm text-[#8E98A8]">
          No blocks match the current filter.
        </div>
      ) : (
        <div className="bg-[#171B21] border border-[#262C36] rounded-md divide-y divide-[#262C36]">
          {filteredBlocks.map((block) => {
            const status = summary.blockStatuses[block.id];
            const isExpanded = Boolean(expandedIds[block.id]);
            const isDeleting = confirmDeleteId === block.id;

            return (
              <div key={block.id} className="transition-colors">
                <div className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Identity + unboxed metadata */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleExpand(block.id)}
                        aria-label={isExpanded ? 'Collapse targets' : 'Expand targets'}
                        className="p-1 -ml-1 rounded text-[#646E7D] hover:text-[#F1F3F5] hover:bg-[#1E232B] transition-colors shrink-0"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>

                      <h3 className="font-display font-semibold text-[15px] text-[#F1F3F5] truncate">
                        {block.name}
                      </h3>

                      <span className="text-[#343C49]" aria-hidden="true">
                        ·
                      </span>

                      <span className={`text-xs font-medium whitespace-nowrap ${getStatusColor(status)}`}>
                        {status.stateLabel}
                      </span>
                    </div>

                    <div className="pl-7 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#8E98A8]">
                      <span className="text-[#CBD2DC]">
                        {block.mode === 'strict' ? 'Strict Schedule' : 'Limit Quota'}
                      </span>
                      <span className="text-[#343C49]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {block.websites.length}{' '}
                        {block.websites.length === 1 ? 'website' : 'websites'}
                      </span>
                      <span className="text-[#343C49]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {block.apps.length} {block.apps.length === 1 ? 'app' : 'apps'}
                      </span>
                      <span className="text-[#343C49]" aria-hidden="true">
                        ·
                      </span>
                      <span className="truncate">{formatScheduleSummary(block)}</span>
                    </div>

                    {/* Limit mode live quota / countdown telemetry */}
                    {block.mode === 'limit' && block.enabled && (
                      <div className="pl-7 pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className="text-[#8E98A8]">
                          Quota left:{' '}
                          <span className="font-mono tabular-nums text-[#F1F3F5]">
                            {formatMinutesHuman(Math.ceil(status.remainingQuotaSeconds / 60))}
                          </span>
                        </span>
                        <span className="text-[#343C49]" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-[#8E98A8]">
                          Sessions left:{' '}
                          <span className="font-mono tabular-nums text-[#F1F3F5]">
                            {status.remainingSessionsToday} / {block.limitConfig.maxSessionsPerDay}
                          </span>
                        </span>
                        {status.stateLabel === 'Cooldown' && (
                          <>
                            <span className="text-[#343C49]" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[#F59E0B] font-mono tabular-nums inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              Spacing {formatDurationCompact(status.cooldownRemainingSeconds)}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right: Session Controls + Edit/Toggle/Delete */}
                  <div className="pl-7 lg:pl-0 flex flex-wrap items-center gap-3 shrink-0">
                    {block.mode === 'limit' && block.enabled && (
                      <>
                        {status.stateLabel === 'Session Active' ? (
                          <div className="flex items-center gap-3">
                            <span className="font-mono text-sm font-semibold tabular-nums text-[#22C55E]">
                              {formatDurationCompact(status.activeSessionRemainingSeconds)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onStopSession(block.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F1F3F5] border border-[#343C49] transition-colors whitespace-nowrap"
                            >
                              <Square className="w-3 h-3 fill-current text-[#EF4444]" />
                              <span>Stop Session</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={!status.canStartSession}
                            onClick={() => onStartSession(block.id)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                              status.canStartSession
                                ? 'bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12]'
                                : 'bg-[#12151A] text-[#646E7D] border border-[#262C36] cursor-not-allowed'
                            }`}
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>
                              {status.stateLabel === 'Cooldown'
                                ? `Wait ${formatDurationCompact(status.cooldownRemainingSeconds)}`
                                : status.stateLabel === 'Quota Exhausted'
                                  ? 'Daily Limit Reached'
                                  : 'Start Session'}
                            </span>
                          </button>
                        )}
                      </>
                    )}

                    {/* Rule enable toggle */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={block.enabled}
                      aria-label={`Toggle ${block.name}`}
                      onClick={() => (isLocked ? onOpenUnlock() : onToggleBlock(block, !block.enabled))}
                      className={`relative inline-flex h-6 w-10 items-center rounded-full border transition-colors ${
                        block.enabled
                          ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60'
                          : 'bg-[#12151A] border-[#343C49]'
                      } ${isLocked ? 'opacity-60' : ''}`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                          block.enabled
                            ? 'translate-x-5 bg-[#F59E0B]'
                            : 'translate-x-1 bg-[#646E7D]'
                        }`}
                      />
                    </button>

                    {/* Edit button */}
                    <button
                      type="button"
                      onClick={() => (isLocked ? onOpenUnlock() : onEditBlock(block))}
                      aria-label={`Edit ${block.name}`}
                      className="p-2 rounded-md text-[#8E98A8] hover:text-[#F1F3F5] hover:bg-[#1E232B] transition-colors"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>

                    {/* Delete button with inline confirm */}
                    {isDeleting ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteBlock(block);
                          }}
                          className="px-2.5 py-1.5 rounded text-xs font-medium bg-[#EF4444] hover:bg-[#DC2626] text-white whitespace-nowrap"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 rounded text-xs font-medium bg-[#1E232B] text-[#8E98A8] hover:text-[#F1F3F5] whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => (isLocked ? onOpenUnlock() : setConfirmDeleteId(block.id))}
                        aria-label={`Delete ${block.name}`}
                        className="p-2 rounded-md text-[#8E98A8] hover:text-[#EF4444] hover:bg-[#1E232B] transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded Targets Drawer */}
                {isExpanded && (
                  <div className="px-5 pb-4 pt-1 pl-12 grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#262C36]/60 bg-[#12151A]/50">
                    <div className="space-y-1.5 pt-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E98A8]">
                        <Globe className="w-3.5 h-3.5 text-[#646E7D]" />
                        <span>Firefox & Hosts Websites ({block.websites.length})</span>
                      </div>
                      {block.websites.length === 0 ? (
                        <p className="text-xs text-[#646E7D]">No websites targeted</p>
                      ) : (
                        <div className="text-xs font-mono text-[#CBD2DC] leading-6">
                          {block.websites.join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 pt-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-[#8E98A8]">
                        <Monitor className="w-3.5 h-3.5 text-[#646E7D]" />
                        <span>Windows Executables ({block.apps.length})</span>
                      </div>
                      {block.apps.length === 0 ? (
                        <p className="text-xs text-[#646E7D]">No desktop apps targeted</p>
                      ) : (
                        <div className="text-xs font-mono text-[#CBD2DC] leading-6">
                          {block.apps.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
