"use client";

import type { Attempt, AttemptKind, CvEvidence, Review } from "@sendsei/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DivergenceCard } from "./panels/divergence-card";
import { KeyMoments, type KeyMomentCard } from "./panels/key-moments";
import { MomentDetail } from "./panels/moment-detail";
import { AttemptPlayerView } from "./player/attempt-player";
import { useAttemptPlayer } from "./player/use-attempt-player";
import {
  allLimitations,
  analysisSpan,
  attemptsSharePhases,
  buildPhaseIndex,
  contactsAt,
  flagsOf,
  formatTime,
  framesFor,
  keyMomentsOf,
  mapTimeAcrossAttempts,
  mediaUrl,
  metricsById,
  nearestFrame,
  phaseAt,
} from "./review-data";
import { ReviewTimeline, type SelectedMoment } from "./timeline/review-timeline";

type SyncMode = "independent" | "phase-locked";

/** Below this a follow-seek is imperceptible and only causes seek thrash. */
const SYNC_EPSILON_MS = 80;

export interface ReviewStatus {
  source?: string;
  error?: string | null;
  model?: string | null;
}

export function ReviewExperience({
  evidence,
  review,
  jobId = null,
  source = "job",
  reviewStatus = null,
}: {
  evidence: CvEvidence;
  review: Review;
  jobId?: string | null;
  /**
   * "job" live analysis · "demo" cached real pipeline run served statically ·
   * "sample" hand-authored fixture. The three must never be presented alike:
   * only "sample" contains numbers no climber produced.
   */
  source?: "job" | "demo" | "sample";
  reviewStatus?: ReviewStatus | null;
}) {
  const failed = evidence.attempts.failed;
  // The contract now allows a standalone (single-attempt) analysis with no
  // reference send. This comparison UI assumes a reference, so fall back to the
  // failed attempt to stay type-safe; a true single-attempt layout is Phase 3
  // work. The baked demo always carries a reference, so it renders correctly.
  const reference = evidence.attempts.reference ?? failed;
  const attemptFor = (kind: AttemptKind): Attempt => (kind === "failed" ? failed : reference);

  const indexes = useMemo(
    () => ({
      failed: buildPhaseIndex(failed.phases),
      reference: buildPhaseIndex(reference.phases),
    }),
    [failed, reference],
  );
  const metrics = useMemo(() => metricsById(evidence), [evidence]);
  const frames = useMemo(
    () => ({ failed: framesFor(evidence, "failed"), reference: framesFor(evidence, "reference") }),
    [evidence],
  );

  const players = {
    failed: useAttemptPlayer(failed.duration_ms),
    reference: useAttemptPlayer(reference.duration_ms),
  };

  const [focus, setFocus] = useState<AttemptKind>("failed");
  const [selected, setSelected] = useState<SelectedMoment | null>(null);

  const canPhaseLock = useMemo(
    () => attemptsSharePhases(indexes.failed, indexes.reference),
    [indexes],
  );
  const [syncMode, setSyncMode] = useState<SyncMode>("independent");
  const effectiveSync: SyncMode = canPhaseLock ? syncMode : "independent";

  // Mirror the focused attempt's position onto its partner by matching phases.
  const partnerSeek = players[focus === "failed" ? "reference" : "failed"].seek;
  const focusedTime = players[focus].timeMs;
  const partnerTime = players[focus === "failed" ? "reference" : "failed"].timeMs;
  const lastSynced = useRef(-1);
  useEffect(() => {
    if (effectiveSync !== "phase-locked") return;
    const from = indexes[focus];
    const to = indexes[focus === "failed" ? "reference" : "failed"];
    const mapped = mapTimeAcrossAttempts(from, to, focusedTime);
    if (mapped === null) return;
    if (Math.abs(mapped - partnerTime) < SYNC_EPSILON_MS) return;
    if (lastSynced.current === mapped) return;
    lastSynced.current = mapped;
    partnerSeek(mapped);
  }, [effectiveSync, focus, focusedTime, partnerTime, indexes, partnerSeek]);

  const seekBoth = useCallback(
    (kind: AttemptKind, ms: number) => {
      players[kind].seek(ms);
      const other = kind === "failed" ? "reference" : "failed";
      const mapped = mapTimeAcrossAttempts(indexes[kind], indexes[other], ms);
      if (mapped !== null) players[other].seek(mapped);
    },
    [players, indexes],
  );

  const jumpToDivergence = useCallback(() => {
    const { failed_frame_id, reference_frame_id } = review.first_divergence;
    const failedFrame = evidence.evidence_frames.find((f) => f.frame_id === failed_frame_id);
    const referenceFrame = evidence.evidence_frames.find((f) => f.frame_id === reference_frame_id);
    players.failed.pause();
    players.reference.pause();
    if (failedFrame) players.failed.seek(failedFrame.time_ms);
    if (referenceFrame) players.reference.seek(referenceFrame.time_ms);
  }, [review, evidence, players]);

  const limitations = useMemo(
    () => allLimitations(evidence, review.limitations),
    [evidence, review],
  );

  const selectedFrame = selected
    ? nearestFrame(frames[focus], selected.phaseId, selected.atMs)
    : null;

  // Key moments for the attempt being diagnosed. Each carries its originating
  // flag so the card can show the rule that produced the ranking.
  const keyMomentCards: KeyMomentCard[] = useMemo(() => {
    const flags = flagsOf(failed);
    return keyMomentsOf(failed).map((moment) => {
      const frame = nearestFrame(frames.failed, moment.phase_id, moment.time_ms);
      return {
        moment,
        phase: failed.phases.find((p) => p.phase_id === moment.phase_id) ?? null,
        flag:
          flags.find((f) => f.phase_id === moment.phase_id && f.kind === moment.kind) ?? null,
        frame,
        frameUrl: mediaUrl(jobId, frame?.image_url),
      };
    });
  }, [failed, frames.failed, jobId]);

  const selectKeyMoment = useCallback(
    (card: KeyMomentCard) => {
      setFocus("failed");
      players.failed.pause();
      players.failed.seek(card.moment.time_ms);
      const mapped = mapTimeAcrossAttempts(indexes.failed, indexes.reference, card.moment.time_ms);
      if (mapped !== null) players.reference.seek(mapped);
      setSelected({
        id: `${card.moment.phase_id}:${card.moment.kind}`,
        phaseId: card.moment.phase_id,
        atMs: card.moment.time_ms,
        title: card.moment.kind.replace(/_/g, " "),
        detail: card.flag
          ? `${card.flag.limbs.map((l) => l.replace("_", " ")).join(", ")}${
              card.flag.hold_ids.length ? ` on ${card.flag.hold_ids.join(", ")}` : ""
            }`
          : "",
        formula: card.flag?.formula ?? card.moment.formula,
        metricIds: card.flag?.metric_ids ?? [],
        evidenceQuality: card.flag?.evidence_quality,
        qualityReasons: card.flag?.quality_reasons,
        origin: "pipeline",
      });
    },
    [players, indexes],
  );

  const unreviewed = reviewStatus != null && reviewStatus.source !== "openai";

  return (
    <div className="review-shell shell">
      <header className="review-heading">
        <div>
          <p className="eyebrow">Game Review</p>
          <h1>{evidence.route.name}</h1>
        </div>
        <div className="review-status">
          <span className="quality-dot" /> Evidence quality:{" "}
          <strong>{review.first_divergence.evidence_quality}</strong>
        </div>
      </header>

      {source === "sample" && (
        <div className="evidence-warning sample-banner">
          <strong>Sample data</strong>
          <span>
            These measurements are a hand-authored fixture, not output from the analysis
            pipeline. Upload two clips to see a real review.
          </span>
        </div>
      )}

      {source === "demo" && (
        <div className="evidence-warning sample-banner demo-banner">
          <strong>Recorded demo</strong>
          <span>
            A cached run of the real pipeline, served as static files so it works even if
            the worker or model is unreachable. The measurements below are unmodified
            pipeline output.
          </span>
        </div>
      )}

      {/* The measurements below are real either way; only the coaching text is
          missing. Say exactly that, rather than letting placeholder prose sit
          where a grounded review belongs. */}
      {unreviewed && (
        <div className="evidence-warning sample-banner">
          <strong>No coaching review</strong>
          <span>
            The grounded reviewer did not run, so the cue and interpretation below are
            placeholders. Everything measured — phases, holds, flags and key moments — is
            real pipeline output.
            {reviewStatus?.error ? ` (${reviewStatus.error})` : ""}
          </span>
        </div>
      )}

      <div className="stage-pair">
        {(["failed", "reference"] as AttemptKind[]).map((kind) => {
          const attempt = attemptFor(kind);
          const player = players[kind];
          const phase = phaseAt(indexes[kind], player.timeMs);
          const contacts = contactsAt(indexes[kind], player.timeMs);
          const flagged = new Set(
            (phase?.flags ?? []).flatMap((flag) => flag.hold_ids),
          );
          return (
            <AttemptPlayerView
              key={kind}
              kind={kind}
              player={player}
              videoUrl={mediaUrl(jobId, attempt.video_url)}
              holds={evidence.route.holds}
              contacts={contacts}
              flaggedHoldIds={flagged}
              poseFrame={phase?.landmarks[0] ?? null}
              phaseLabel={phase ? `${phase.phase_id} · ${phase.label}` : null}
              focused={focus === kind}
              onFocus={() => setFocus(kind)}
            />
          );
        })}
      </div>

      <div className="player-controls">
        <button
          className="play-button"
          onClick={() => players[focus].toggle()}
          aria-label={players[focus].playing ? "Pause" : "Play"}
        >
          {players[focus].playing ? "Ⅱ" : "▶"}
        </button>
        <span>{formatTime(players[focus].timeMs)}</span>
        <span className="control-spacer" />
        <span>{formatTime(analysisSpan(attemptFor(focus)))}</span>

        <div className="sync-toggle" role="group" aria-label="Clip synchronisation">
          <button
            className={effectiveSync === "independent" ? "is-on" : ""}
            onClick={() => setSyncMode("independent")}
          >
            Independent
          </button>
          <button
            className={effectiveSync === "phase-locked" ? "is-on" : ""}
            disabled={!canPhaseLock}
            onClick={() => setSyncMode("phase-locked")}
            title={
              canPhaseLock
                ? "Aligned by matching phase, not by stretching the clip"
                : "The two attempts share no phase IDs, so they cannot be aligned"
            }
          >
            Phase-locked
          </button>
        </div>
      </div>

      <KeyMoments
        cards={keyMomentCards}
        selectedId={selected?.id ?? null}
        onSelect={selectKeyMoment}
      />

      {effectiveSync === "phase-locked" && (
        <p className="sync-note">Aligned by matching phase, not by stretching the clip.</p>
      )}
      {!canPhaseLock && syncMode === "phase-locked" && (
        <p className="sync-note">
          These attempts share no phase IDs, so they are shown independently.
        </p>
      )}

      {(["failed", "reference"] as AttemptKind[]).map((kind) => {
        const attempt = attemptFor(kind);
        const player = players[kind];
        return (
          <section key={kind} className="timeline-block" aria-label={`${kind} timeline`}>
            <h2 className="timeline-title">
              {kind === "failed" ? "Failed attempt" : "Reference send"}
            </h2>
            <ReviewTimeline
              phases={attempt.phases}
              flags={flagsOf(attempt)}
              keyMoments={keyMomentsOf(attempt)}
              marks={review.timeline_marks.filter((mark) =>
                attempt.phases.some((phase) => phase.phase_id === mark.phase_id),
              )}
              spanMs={analysisSpan(attempt)}
              durationMs={attempt.duration_ms}
              timeMs={player.timeMs}
              activePhaseId={phaseAt(indexes[kind], player.timeMs)?.phase_id ?? null}
              selectedId={selected?.id ?? null}
              onSeek={(ms) => {
                setFocus(kind);
                player.pause();
                if (effectiveSync === "phase-locked") seekBoth(kind, ms);
                else player.seek(ms);
              }}
              onSelect={(moment) => {
                setFocus(kind);
                setSelected(moment);
              }}
            />
          </section>
        );
      })}

      <section className="review-grid">
        <DivergenceCard review={review} metrics={metrics} onJump={jumpToDivergence} />
        {selected ? (
          <MomentDetail
            moment={selected}
            frame={selectedFrame}
            frameUrl={mediaUrl(jobId, selectedFrame?.image_url)}
            metrics={metrics}
          />
        ) : (
          <aside className="cue-card">
            <p className="eyebrow">One cue</p>
            <blockquote>&ldquo;{review.one_cue}&rdquo;</blockquote>
            <div className="drill">
              <span>Try this drill</span>
              <p>{review.drill}</p>
            </div>
          </aside>
        )}
      </section>

      {selected && (
        <section className="review-grid secondary">
          <aside className="cue-card">
            <p className="eyebrow">One cue</p>
            <blockquote>&ldquo;{review.one_cue}&rdquo;</blockquote>
            <div className="drill">
              <span>Try this drill</span>
              <p>{review.drill}</p>
            </div>
          </aside>
        </section>
      )}

      <section className="limitations">
        <div>
          <p className="eyebrow">Known limitations</p>
          <h2>What this review cannot tell you.</h2>
        </div>
        <ul>
          {limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
