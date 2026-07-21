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
      "Analysis persistence is unavailable. Configure the active persistence provider in the deployment environment.",
    );
  }
  return new AnalysisPersistence(bindings.DB, bindings.UPLOADS);
}
