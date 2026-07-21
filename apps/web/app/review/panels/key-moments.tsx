"use client";

import type { EvidenceFrame, KeyMoment, Phase, PhaseFlag } from "@sendsei/contracts";
import { formatTime } from "../review-data";

/** Same glyphs as the timeline and pipeline/render_review.py. */
const GLYPH: Record<PhaseFlag["kind"], string> = {
  crux_candidate: "★",
  regrab: "↻",
  high_sway: "∿",
  long_dwell: "◷",
  quick_execution: "»",
  low_visibility: "◍",
};

const HEADLINE: Record<PhaseFlag["kind"], string> = {
  crux_candidate: "Hardest sequence",
  regrab: "Readjusted grip",
  high_sway: "Body swung",
  long_dwell: "Held position",
  quick_execution: "Moved fast",
  low_visibility: "Hard to see",
};

export interface KeyMomentCard {
  moment: KeyMoment;
  phase: Phase | null;
  flag: PhaseFlag | null;
  frame: EvidenceFrame | null;
  frameUrl: string | null;
}

/**
 * The three moments the pipeline ranked highest, up front.
 *
 * This is a mechanical ranking by fixed flag priority — not a difficulty or
 * severity judgement — so the cards name what was measured and show the rule
 * underneath rather than grading the climber.
 */
export function KeyMoments({
  cards,
  selectedId,
  onSelect,
}: {
  cards: KeyMomentCard[];
  selectedId: string | null;
  onSelect: (card: KeyMomentCard) => void;
}) {
  if (cards.length === 0) return null;

  return (
    <section className="key-moments" aria-label="Key moments">
      <div className="key-moments-head">
        <p className="eyebrow">Key moments</p>
        <span>Ranked by fixed rule priority, not by difficulty</span>
      </div>
      <ol className="key-moment-list">
        {cards.map((card) => {
          const { moment, phase, flag, frameUrl } = card;
          const id = `${moment.phase_id}:${moment.kind}`;
          return (
            <li key={id}>
              <button
                className={`key-moment${selectedId === id ? " is-selected" : ""}`}
                onClick={() => onSelect(card)}
              >
                <span className="km-rank">{moment.rank}</span>
                <span className="km-thumb">
                  {frameUrl ? (
                    <img src={frameUrl} alt="" loading="lazy" />
                  ) : (
                    <span className="km-thumb-empty" aria-hidden="true" />
                  )}
                  <span className="km-glyph" aria-hidden="true">{GLYPH[moment.kind]}</span>
                </span>
                <span className="km-body">
                  <strong>{HEADLINE[moment.kind]}</strong>
                  <span className="km-meta">
                    {formatTime(moment.time_ms)} · {phase?.label ?? moment.phase_id}
                  </span>
                  {flag && (
                    <span className="km-rule" title={flag.formula}>
                      {flag.formula}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
