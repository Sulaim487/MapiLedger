interface TopBarProps {
  onOpenWorkspace: () => void;
  isAuthenticated: boolean;
}

export function TopBar({ onOpenWorkspace, isAuthenticated }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#DDD7CA] bg-[#F7F4EE]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-4">
        <a
          href="#top"
          className="font-display text-xl font-semibold tracking-tight text-[#1B1A17] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1E5B58]"
        >
          MapiLedger
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534A]"
        >
          <a
            href="#ledger-preview"
            className="hover:text-[#1B1A17] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Margin Preview
          </a>
          <a
            href="#workflow"
            className="hover:text-[#1B1A17] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Workflow
          </a>
          <a
            href="#kitchen-story"
            className="hover:text-[#1B1A17] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Kitchen Craft
          </a>
          <a
            href="#pricing"
            className="hover:text-[#1B1A17] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Pricing
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="px-4 py-2 text-sm font-medium text-[#FAF8F4] bg-[#1E5B58] hover:bg-[#164644] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E5B58]"
          >
            {isAuthenticated ? 'Return to Workspace' : 'Open Live Ledger'}
          </button>
        </div>
      </div>
    </header>
  );
}
