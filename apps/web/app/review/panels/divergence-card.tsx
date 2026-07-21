"use client";

import type { Metric, Review } from "@sendsei/contracts";

/**
 * The review's headline claim, with observation and inference kept visually
 * separate — and the two things the previous version dropped on the floor:
 * the model's own alternative explanations, and the metrics it cited.
 */
export function DivergenceCard({
  review,
  metrics,
  onJump,
}: {
  review: Review;
  metrics: Map<string, Metric>;
  onJump: () => void;
}) {
  const divergence = review.first_divergence;
  const cited = divergence.metric_ids
    .map((id) => metrics.get(id))
    .filter((metric): metric is Metric => Boolean(metric));

  return (
    <article className="divergence-card">
      <div className="card-kicker">
        <span>First divergence</span>
        <strong>{divergence.phase_id}</strong>
      </div>
      <h2>{review.summary}</h2>

      <div className="claim observed">
        <span>Observed</span>
        <p>{divergence.observation}</p>
      </div>
      <div className="claim inferred">
        <span>Inferred</span>
        <p>{divergence.inference}</p>
      </div>

      {divergence.alternative_explanations.length > 0 && (
        <div className="claim alternative">
          <span>Could also be</span>
          <ul>
            {divergence.alternative_explanations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {cited.length > 0 && (
        <table className="metric-compare">
          <caption>Metrics cited by this claim</caption>
          <tbody>
            {cited.map((metric) => (
              <tr key={metric.id}>
                <th scope="row" title={metric.description}>
                  {metric.label}
                </th>
                <td>
                  {metric.value} <small>{metric.unit}</small>
                </td>
                <td className="metric-id">{metric.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <button className="text-button" onClick={onJump}>
        Jump to the evidence →
      </button>
    </article>
  );
}
