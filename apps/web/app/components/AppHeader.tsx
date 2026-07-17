import Link from "next/link";

export function AppHeader({ compact = false }: { compact?: boolean }) {
  return (
    <header className={`site-header shell ${compact ? "site-header-compact" : ""}`}>
      <Link className="brand" href="/" aria-label="Sendsei home">
        <span className="brand-mark">S</span><span>Sendsei</span>
      </Link>
      <nav aria-label="Primary navigation">
        <Link href="/review">Sample review</Link>
        <Link className="nav-cta" href="/analyze">Analyze on your phone</Link>
      </nav>
    </header>
  );
}
