import Link from "next/link";
import { AppHeader } from "./components/AppHeader";
import { ScrollHero } from "./components/ScrollHero";

const method = [
  ["01", "Review", "Analyze one attempt on its own, or add a successful reference for comparison."],
  ["02", "Ground", "Separate what the video shows from what the system calculates or infers."],
  ["03", "Cue", "Return one concrete correction instead of a wall of generic coaching."],
];

export default function Home() {
  return (
    <main>
      <AppHeader overlay />
      <ScrollHero />

      <section className="method shell" aria-labelledby="method-title">
        <div className="section-heading">
          <p className="eyebrow">How it works</p>
          <h2 id="method-title">A replay you can act on.</h2>
        </div>
        <div className="method-grid">
          {method.map(([number, title, body]) => (
            <article className="method-card" key={number}>
              <span>{number}</span><h3>{title}</h3><p>{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="honesty shell">
        <p className="eyebrow">Built for honest feedback</p>
        <div>
          <h2>Observed. Calculated. Inferred.</h2>
          <p>Every claim shows its evidence level. When a hand or foot is hidden, Sendsei says so—and qualifies or stops the review.</p>
        </div>
        <Link href="/review">Open the evidence →</Link>
      </section>
    </main>
  );
}
