import Link from "next/link";
import { AppHeader } from "./components/AppHeader";

const method = [
  ["01", "Review", "Analyze one attempt on its own, or add a successful reference for comparison."],
  ["02", "Ground", "Separate what the video shows from what the system calculates or infers."],
  ["03", "Cue", "Return one concrete correction instead of a wall of generic coaching."],
];

export default function Home() {
  return (
    <main>
      <AppHeader />
      <section className="hero shell">
        <div className="hero-copy">
          <p className="eyebrow">Game review for climbers</p>
          <h1>See the move that changed the send.</h1>
          <p className="hero-lede">
            Sendsei reviews one climbing attempt like game film—highlighting a priority moment and one cue. Add a successful reference when you want direct comparison.
          </p>
          <div className="hero-actions">
            <Link className="button button-primary" href="/review">Try the sample review</Link>
            <Link className="button button-ghost" href="/analyze">Analyze on my phone</Link>
          </div>
          <p className="trust-line"><span /> Evidence first · no fake send scores · no account required</p>
        </div>
        <div className="hero-visual" aria-label="Illustrative comparison of two climbing attempts">
          <div className="route-line route-line-a" />
          <div className="route-line route-line-b" />
          <div className="hold hold-1">01</div>
          <div className="hold hold-2">02</div>
          <div className="hold hold-3">03</div>
          <div className="hold hold-4">04</div>
          <div className="divergence-pin"><span>First divergence</span><strong>17.6s</strong></div>
          <p className="visual-caption">Failed attempt <span /> Reference send</p>
        </div>
      </section>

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
