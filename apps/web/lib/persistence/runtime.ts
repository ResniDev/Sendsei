import {
  AnalysisPersistence,
  type D1DatabaseLike,
  type R2BucketLike,
} from "./analysis-persistence";

export interface AnalysisBindings {
  DB?: D1DatabaseLike;
  UPLOADS?: R2BucketLike;
}

export function createAnalysisPersistenceFromBindings(
  bindings: AnalysisBindings,
): AnalysisPersistence {
  if (!bindings.DB || !bindings.UPLOADS) {
    throw new Error(
      "Analysis persistence is unavailable. Configure DB and UPLOADS through .openai/hosting.json.",
    );
  }
  return new AnalysisPersistence(bindings.DB, bindings.UPLOADS);
}
