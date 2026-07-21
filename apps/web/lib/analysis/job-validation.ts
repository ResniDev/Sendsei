import {
  type CompleteAnalysisUploadsRequest,
  type CreateAnalysisRequest,
  validateCompleteAnalysisUploadsRequest,
  validateCreateAnalysisRequest,
} from "@sendsei/contracts";

type Validated<T> = { valid: true; errors: []; data: T } | { valid: false; errors: string[]; data?: never };

export function validateCreateAnalysisJobInput(value: unknown): Validated<CreateAnalysisRequest> {
  const validation = validateCreateAnalysisRequest(value);
  return validation.valid
    ? { valid: true, errors: [], data: value as CreateAnalysisRequest }
    : { valid: false, errors: validation.errors };
}

export function validateCompleteUploadsInput(value: unknown): Validated<CompleteAnalysisUploadsRequest> {
  const validation = validateCompleteAnalysisUploadsRequest(value);
  return validation.valid
    ? { valid: true, errors: [], data: value as CompleteAnalysisUploadsRequest }
    : { valid: false, errors: validation.errors };
}

export function isSafeJobId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,128}$/.test(value);
}
