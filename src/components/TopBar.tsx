import { Lock, Plus } from 'lucide-react';
import type { NavSection } from './Sidebar';

interface TopBarProps {
  activeSection: NavSection;
  isLocked: boolean;
  onCreateBlock: () => void;
  onOpenUnlock: () => void;
}

const SECTION_TITLES: Record<NavSection, string> = {
  blocks: 'Blocks',
  lock: 'Settings Lock',
  windows: 'Windows Setup',
};

export function TopBar({
  activeSection,
  isLocked,
  onCreateBlock,
  onOpenUnlock,
}: TopBarProps) {
  return (
    <header className="h-14 shrink-0 px-6 bg-[#0D0F12] border-b border-[#262C36] flex items-center justify-between gap-8">
      <div className="flex items-center gap-2 text-sm whitespace-nowrap shrink-0">
        <span className="text-[#646E7D]">Ironclad</span>
        <span className="text-[#343C49]" aria-hidden="true">
          /
        </span>
        <span className="font-display font-semibold text-[#F1F3F5]">
          {SECTION_TITLES[activeSection]}
        </span>
      </div>

      <div className="flex items-center shrink-0">
        {isLocked ? (
          <button
            type="button"
            onClick={onOpenUnlock}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-medium bg-[#1E232B] hover:bg-[#262C36] text-[#F59E0B] border border-[#343C49] transition-colors whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Unlock Settings</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onCreateBlock}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#D97706] text-[#0D0F12] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>New Block</span>
          </button>
        )}
      </div>
    </header>
  );
}
