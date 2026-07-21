import assert from "node:assert/strict";
import test from "node:test";

import { reserveDailyQuota } from "../lib/access/quota.ts";

class MemoryQuotaStore {
  rows = [];
  sequence = 0;

  async deleteExpired(userId, nowIso) {
    this.rows = this.rows.filter((row) => row.user_id !== userId || row.job_id || row.reserved_until >= nowIso);
  }

  async findReservation(userId, clientRequestId) {
    return this.rows.find((row) => row.user_id === userId && row.client_request_id === clientRequestId) ?? null;
  }

  async tryReserve(input) {
    if (this.rows.some((row) => row.client_request_id === input.clientRequestId)) return { row: null, conflict: true };
    if (this.rows.some((row) => row.user_id === input.userId && row.usage_date === input.usageDate && row.daily_slot === input.dailySlot)) {
      return { row: null, conflict: true };
    }
    const row = {
      id: `reservation-${++this.sequence}`,
      user_id: input.userId,
      client_request_id: input.clientRequestId,
      job_id: null,
      usage_date: input.usageDate,
      daily_slot: input.dailySlot,
      reservation_status: "reserved",
      reserved_until: input.reservedUntil,
      review_status: "pending",
    };
    this.rows.push(row);
    return { row, conflict: false };
  }
}

test("reserves exactly three UTC daily review slots", async () => {
  const store = new MemoryQuotaStore();
  const now = new Date("2026-07-21T23:55:00.000Z");
  const rows = await Promise.all([1, 2, 3, 4].map((index) => reserveDailyQuota("user-1", `request-${index}`, store, now)));
  assert.deepEqual(rows.filter(Boolean).map((row) => row.daily_slot).sort(), [1, 2, 3]);
  assert.equal(rows.filter((row) => row === null).length, 1);
  const requestTwo = store.rows.find((row) => row.client_request_id === "request-2");
  assert.equal((await reserveDailyQuota("user-1", "request-2", store, now))?.id, requestTwo?.id);
  assert.equal((await reserveDailyQuota("user-1", "request-next-day", store, new Date("2026-07-22T00:01:00.000Z")))?.daily_slot, 1);
});

test("expired ambiguous reservations stop consuming quota", async () => {
  const store = new MemoryQuotaStore();
  await reserveDailyQuota("user-1", "expired-request", store, new Date("2026-07-21T10:00:00.000Z"));
  const afterExpiry = await reserveDailyQuota("user-1", "replacement-request", store, new Date("2026-07-21T10:16:00.000Z"));
  assert.equal(afterExpiry?.daily_slot, 1);
  assert.equal(store.rows.some((row) => row.client_request_id === "expired-request"), false);
});

test("concurrent retries share one idempotent reservation", async () => {
  const store = new MemoryQuotaStore();
  const now = new Date("2026-07-21T10:00:00.000Z");
  const rows = await Promise.all(
    Array.from({ length: 8 }, () => reserveDailyQuota("user-1", "same-request", store, now)),
  );
  assert.equal(new Set(rows.map((row) => row?.id)).size, 1);
  assert.equal(store.rows.length, 1);
});
