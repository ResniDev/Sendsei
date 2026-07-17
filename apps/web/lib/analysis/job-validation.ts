import {
  type CreateAnalysisRequest,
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

export function isSafeJobId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,128}$/.test(value);
}

