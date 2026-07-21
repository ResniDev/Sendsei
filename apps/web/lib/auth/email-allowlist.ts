export const ALLOWED_LOGIN_EMAILS = [
  "testing@devpost.com",
  "build-week-event@openai.com",
  "andresresnikowski@gmail.com",
  "olartgabo@gmail.com",
] as const;

const allowedLoginEmails = new Set<string>(ALLOWED_LOGIN_EMAILS);

export function isAllowedLoginEmail(value: unknown): value is string {
  return typeof value === "string" && allowedLoginEmails.has(value.trim().toLowerCase());
}
