import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthenticatedUser, safeNextPath } from "@/lib/auth/session";
import { signInWithGoogle } from "./actions";
import styles from "./login.module.css";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  auth_not_configured: "Sign-in is not configured on this deployment yet.",
  oauth_start_failed: "Google sign-in could not be started. Please try again.",
  oauth_callback_failed: "Google sign-in did not complete. Please try again.",
  account_not_allowed: "This Google account is not invited to the private preview.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next, "/analyze");
  if (await getAuthenticatedUser()) redirect(next);

  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <Link className={styles.brand} href="/" aria-label="Sendsei home"><span>S</span> Sendsei</Link>
        <p className={styles.eyebrow}>Your private reviews</p>
        <h1>Sign in to analyze a climb.</h1>
        <p>Google sign-in keeps each upload, analysis status, and result tied to its owner.</p>
        {params.error && <p className={styles.error} role="alert">{errors[params.error] ?? "Sign-in failed."}</p>}
        <form action={signInWithGoogle}>
          <input type="hidden" name="next" value={next} />
          <button type="submit">Continue with Google</button>
        </form>
        <p className={styles.note}>The public sample review does not require an account.</p>
        <Link className={styles.sample} href="/review">Open sample review</Link>
      </section>
    </main>
  );
}
