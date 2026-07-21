"use client";

import type { EvidenceFrame, Metric } from "@sendsei/contracts";
import { formatTime } from "../review-data";
import type { SelectedMoment } from "../timeline/review-timeline";

/**
 * What a selected timeline moment is made of.
 *
 * For pipeline measurements this shows the `formula` verbatim rather than a
 * paraphrase — the rule that fired is the evidence, and rewording it in
 * friendlier language would quietly turn a measurement into a claim.
 */
export function MomentDetail({
  moment,
  frame,
  frameUrl,
  metrics,
}: {
  moment: SelectedMoment;
  frame: EvidenceFrame | null;
  frameUrl: string | null;
  metrics: Map<string, Metric>;
}) {
  const cited = moment.metricIds
    .map((id) => metrics.get(id))
    .filter((metric): metric is Metric => Boolean(metric));

  return (
    <aside className={`moment-detail origin-${moment.origin}`}>
      <div className="card-kicker">
        <span>{moment.origin === "pipeline" ? "Pipeline measurement" : "Reviewer note"}</span>
        <strong>
          {moment.phaseId} · {formatTime(moment.atMs)}
        </strong>
      </div>
      <h3>{moment.title}</h3>
      {moment.detail && <p className="moment-body">{moment.detail}</p>}

      {moment.formula && (
        <p className="moment-formula">
          <span>Rule that fired</span>
          <code>{moment.formula}</code>
        </p>
      )}

      {moment.evidenceQuality && (
        <p className="moment-quality">
          Evidence quality: <strong>{moment.evidenceQuality}</strong>
          {moment.qualityReasons && moment.qualityReasons.length > 0 && (
            <span> — {moment.qualityReasons.join("; ")}</span>
          )}
        </p>
      )}

      {cited.length > 0 && (
        <ul className="moment-metrics">
          {cited.map((metric) => (
            <li key={metric.id} title={metric.description}>
              {metric.label}: <b>{metric.value}</b> <small>{metric.unit}</small>
            </li>
          ))}
        </ul>
      )}

      {frame && (
        <figure className="moment-frame">
          {frameUrl ? (
            <img src={frameUrl} alt={frame.caption} loading="lazy" />
          ) : (
            <div className="frame-missing">Frame image not available in this data</div>
          )}
          <figcaption>
            {frame.frame_id} · {frame.caption}
          </figcaption>
        </figure>
      )}
    </aside>
  );
}
