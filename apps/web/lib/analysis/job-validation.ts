import {
  type CompleteAnalysisUploadsRequest,
  type CreateAnalysisRequest,
  validateCompleteAnalysisUploadsRequest,
  validateCreateAnalysisRequest,
} from "@sendsei/contracts";

export function validateCreateAnalysisJobInput(value: unknown): {
  valid: boolean;
  errors: string[];
  data?: CreateAnalysisRequest;
} {
  const validation = validateCreateAnalysisRequest(value);
  return validation.valid
    ? { valid: true, errors: [], data: value as CreateAnalysisRequest }
    : validation;
}

export function validateCompleteUploadsInput(value: unknown): {
  valid: boolean;
  errors: string[];
  data?: CompleteAnalysisUploadsRequest;
} {
  const validation = validateCompleteAnalysisUploadsRequest(value);
  return validation.valid
    ? { valid: true, errors: [], data: value as CompleteAnalysisUploadsRequest }
    : validation;
}

export function isSafeJobId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,128}$/.test(value);
}
