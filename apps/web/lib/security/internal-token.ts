import { timingSafeEqual } from "node:crypto";

export function validBearerToken(authorization: string | null, expected: string | undefined) {
  if (!expected) return false;
  const prefix = "Bearer ";
  if (!authorization?.startsWith(prefix)) return false;
  const actualBuffer = Buffer.from(authorization.slice(prefix.length), "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
