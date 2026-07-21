import { createAdminClient } from "@/lib/supabase/admin";
import { reserveDailyQuota, type QuotaStore } from "./quota";
export { reservationDeadline, utcUsageDate } from "./quota";

export interface AnalysisAccessRow {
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

export interface ReviewUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
}

export interface AnalysisAccessStore extends QuotaStore<AnalysisAccessRow> {
  deleteExpired(userId: string, nowIso: string): Promise<void>;
  findReservation(userId: string, clientRequestId: string): Promise<AnalysisAccessRow | null>;
  tryReserve(input: {
    userId: string;
    clientRequestId: string;
    usageDate: string;
    dailySlot: number;
    reservedUntil: string;
  }): Promise<{ row: AnalysisAccessRow | null; conflict: boolean }>;
  release(id: string, userId: string): Promise<void>;
  attachJob(id: string, userId: string, jobId: string): Promise<AnalysisAccessRow>;
}

function asAccessRow(value: unknown): AnalysisAccessRow {
  return value as AnalysisAccessRow;
}

export class SupabaseAnalysisAccessStore implements AnalysisAccessStore {
  private readonly supabase = createAdminClient();

  async deleteExpired(userId: string, nowIso: string) {
    const { error } = await this.supabase
      .from("analysis_job_access")
      .delete()
      .eq("user_id", userId)
      .eq("reservation_status", "reserved")
      .is("job_id", null)
      .lt("reserved_until", nowIso);
    if (error) throw new Error(`analysis_access_cleanup_failed:${error.code}`);
  }

  async findReservation(userId: string, clientRequestId: string) {
    const { data, error } = await this.supabase
      .from("analysis_job_access")
      .select("*")
      .eq("user_id", userId)
      .eq("client_request_id", clientRequestId)
      .maybeSingle();
    if (error) throw new Error(`analysis_access_lookup_failed:${error.code}`);
    return data ? asAccessRow(data) : null;
  }

  async tryReserve(input: {
    userId: string;
    clientRequestId: string;
    usageDate: string;
    dailySlot: number;
    reservedUntil: string;
  }) {
    const { data, error } = await this.supabase
      .from("analysis_job_access")
      .insert({
        user_id: input.userId,
        client_request_id: input.clientRequestId,
        usage_date: input.usageDate,
        daily_slot: input.dailySlot,
        reserved_until: input.reservedUntil,
      })
      .select("*")
      .single();
    if (error?.code === "23505") return { row: null, conflict: true };
    if (error) throw new Error(`analysis_access_reserve_failed:${error.code}`);
    return { row: asAccessRow(data), conflict: false };
  }

  async release(id: string, userId: string) {
    const { error } = await this.supabase
      .from("analysis_job_access")
      .delete()
      .eq("id", id)
      .eq("user_id", userId)
      .eq("reservation_status", "reserved")
      .is("job_id", null);
    if (error) throw new Error(`analysis_access_release_failed:${error.code}`);
  }

  async attachJob(id: string, userId: string, jobId: string) {
    const { data, error } = await this.supabase
      .from("analysis_job_access")
      .update({
        job_id: jobId,
        reservation_status: "active",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", userId)
      .eq("reservation_status", "reserved")
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`analysis_access_attach_failed:${error.code}`);
    if (data) return asAccessRow(data);

    // A concurrent idempotent retry may have attached the same worker job first.
    const { data: existing, error: lookupError } = await this.supabase
      .from("analysis_job_access")
      .select("*")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (lookupError) throw new Error(`analysis_access_attach_lookup_failed:${lookupError.code}`);
    const row = existing ? asAccessRow(existing) : null;
    if (row?.reservation_status === "active" && row.job_id === jobId) return row;
    throw new Error("analysis_access_attach_conflict");
  }
}

export async function reserveAnalysisAccess(
  userId: string,
  clientRequestId: string,
  options: { now?: Date; store?: AnalysisAccessStore } = {},
) {
  const now = options.now ?? new Date();
  const store = options.store ?? new SupabaseAnalysisAccessStore();
  return reserveDailyQuota(userId, clientRequestId, store, now);
}

export async function releaseAnalysisAccess(
  reservation: AnalysisAccessRow,
  store: AnalysisAccessStore = new SupabaseAnalysisAccessStore(),
) {
  await store.release(reservation.id, reservation.user_id);
}

export async function attachAnalysisJob(
  reservation: AnalysisAccessRow,
  jobId: string,
  store: AnalysisAccessStore = new SupabaseAnalysisAccessStore(),
) {
  return store.attachJob(reservation.id, reservation.user_id, jobId);
}

export async function userOwnsAnalysisJob(userId: string, jobId: string) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("analysis_job_access")
    .select("id")
    .eq("user_id", userId)
    .eq("job_id", jobId)
    .eq("reservation_status", "active")
    .maybeSingle();
  if (error) throw new Error(`analysis_access_owner_failed:${error.code}`);
  return Boolean(data);
}

export async function beginAnalysisReview(jobId: string) {
  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("analysis_job_access")
    .update({ review_status: "running", review_started_at: now, updated_at: now })
    .eq("job_id", jobId)
    .eq("reservation_status", "active")
    .eq("review_status", "pending")
    .select("*")
    .maybeSingle();
  if (error) throw new Error(`analysis_review_begin_failed:${error.code}`);
  return data ? asAccessRow(data) : null;
}

export async function finishAnalysisReview(
  jobId: string,
  result: {
    succeeded: boolean;
    provider?: string;
    model?: string;
    responseId?: string;
    usage?: ReviewUsage;
    errorCode?: string;
  },
) {
  const supabase = createAdminClient();
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("analysis_job_access")
    .update({
      review_status: result.succeeded ? "succeeded" : "failed",
      review_provider: result.provider ?? null,
      review_model: result.model ?? null,
      review_response_id: result.responseId ?? null,
      input_tokens: result.usage?.inputTokens ?? null,
      output_tokens: result.usage?.outputTokens ?? null,
      reasoning_tokens: result.usage?.reasoningTokens ?? null,
      review_error_code: result.errorCode ?? null,
      review_completed_at: now,
      updated_at: now,
    })
    .eq("job_id", jobId)
    .eq("review_status", "running");
  if (error) throw new Error(`analysis_review_finish_failed:${error.code}`);
}
