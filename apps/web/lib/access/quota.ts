export interface QuotaReservation {
  id: string;
  user_id: string;
  client_request_id: string;
  job_id: string | null;
  usage_date: string;
  daily_slot: number;
  reservation_status: "reserved" | "active";
  reserved_until: string;
  review_status: "pending" | "running" | "succeeded" | "failed";
}

export interface QuotaStore<T extends QuotaReservation = QuotaReservation> {
  deleteExpired(userId: string, nowIso: string): Promise<void>;
  findReservation(userId: string, clientRequestId: string): Promise<T | null>;
  tryReserve(input: {
    userId: string;
    clientRequestId: string;
    usageDate: string;
    dailySlot: number;
    reservedUntil: string;
  }): Promise<{ row: T | null; conflict: boolean }>;
}

export function utcUsageDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function reservationDeadline(now = new Date()) {
  return new Date(now.getTime() + 15 * 60 * 1000).toISOString();
}

export async function reserveDailyQuota<T extends QuotaReservation>(
  userId: string,
  clientRequestId: string,
  store: QuotaStore<T>,
  now = new Date(),
) {
  await store.deleteExpired(userId, now.toISOString());
  const existing = await store.findReservation(userId, clientRequestId);
  if (existing) return existing;
  for (let dailySlot = 1; dailySlot <= 3; dailySlot += 1) {
    const result = await store.tryReserve({
      userId,
      clientRequestId,
      usageDate: utcUsageDate(now),
      dailySlot,
      reservedUntil: reservationDeadline(now),
    });
    if (result.row) return result.row;
    if (result.conflict) {
      const concurrentRetry = await store.findReservation(userId, clientRequestId);
      if (concurrentRetry) return concurrentRetry;
    }
  }
  return null;
}
