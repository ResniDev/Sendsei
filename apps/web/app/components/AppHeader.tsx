import Link from "next/link";
import { getAuthenticatedUser } from "@/lib/auth/session";

export async function AppHeader({ compact = false, overlay = false }: { compact?: boolean; overlay?: boolean }) {
  const user = await getAuthenticatedUser();
  return (
    <header className={`site-header shell ${compact ? "site-header-compact" : ""} ${overlay ? "site-header-overlay" : ""}`}>
      <Link className="brand" href="/" aria-label="Sendsei home">
        <span className="brand-mark">S</span><span>Sendsei</span>
      </Link>
      <nav aria-label="Primary navigation">
        <Link href="/review">AI game review</Link>
        {user ? (
          <>
            <Link className="nav-cta" href="/analyze">Analyze on your phone</Link>
            <form action="/auth/signout" method="post"><button className="nav-auth" type="submit">Sign out</button></form>
          </>
        ) : (
          <Link className="nav-cta" href="/login?next=%2Fanalyze">Sign in to analyze</Link>
        )}
      </nav>
    </header>
  );
}
