import type { AiAction, AiConfig, AiUsage } from "./ai.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./http.ts";
import { localDay } from "./time.ts";

/** Who is asking for AI: the device's profile, its IP, and whether it holds an admin session. */
export type AiCaller = { profileId: number; ip: string; admin: boolean };

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Throws unless this caller may make one more `action` call today.
 * Caps are per local day and counted both by profile and by IP; either reaching the cap blocks.
 * An admin's reset of a device today restarts its count. Admins skip the caps.
 */
export function checkAiAllowed(db: Db, config: AiConfig, caller: AiCaller, action: AiAction, now: Date): void {
  if (!config.allowLan && !LOOPBACK.has(caller.ip)) {
    throw new HttpError(403, "ai_lan_off", "AI only works on the computer running Omzig. Its owner can turn on ALLOW_LAN_AI.");
  }
  const blocked = db.prepare("SELECT ai_blocked FROM profiles WHERE id = ?").get(caller.profileId) as { ai_blocked: number } | undefined;
  if (blocked?.ai_blocked) throw new HttpError(403, "ai_blocked", "AI is turned off for this device.");
  if (caller.admin) return;

  const day = localDay(now);
  const reset = db.prepare("SELECT reset_at FROM ai_limit_resets WHERE day = ? AND profile_id = ?").get(day, caller.profileId) as
    | { reset_at: string }
    | undefined;
  const { used } = db
    .prepare(
      `SELECT MAX(
         (SELECT COUNT(*) FROM ai_calls WHERE day = :day AND action = :action AND profile_id = :me AND created_at > :since),
         (SELECT COUNT(*) FROM ai_calls WHERE day = :day AND action = :action AND ip = :ip AND created_at > :since)
       ) AS used`,
    )
    .get({ day, action, me: caller.profileId, ip: caller.ip, since: reset?.reset_at ?? "" }) as { used: number };
  if (used >= config.caps[action]) throw new HttpError(429, "ai_limit", "Daily limit reached on this device, resets at midnight.");
}

export function recordAiCall(db: Db, caller: AiCaller, action: AiAction, usage: AiUsage, now: Date): void {
  db.prepare(
    "INSERT INTO ai_calls (day, profile_id, ip, action, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(localDay(now), caller.profileId, caller.ip, action, usage.inputTokens, usage.outputTokens, now.toISOString());
}

export function estimateUsd(config: AiConfig, usage: AiUsage): number {
  const usd = (usage.inputTokens * config.prices.inputPerM + usage.outputTokens * config.prices.outputPerM) / 1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

export function aiSpendToday(db: Db, config: AiConfig, now: Date) {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(output_tokens), 0) AS output FROM ai_calls WHERE day = ?",
    )
    .get(localDay(now)) as { calls: number; input: number; output: number };
  const usage = { inputTokens: row.input, outputTokens: row.output };
  return { calls: row.calls, ...usage, usd: estimateUsd(config, usage) };
}

// The app runs in one Node process. Reserve in-flight slots before any await, so concurrent
// requests cannot all pass the quota check before a completed call is recorded.
type Pending = { profileId: number; ip: string; action: AiAction };
const inFlight = new WeakMap<Db, Set<Pending>>();
const MAX_AI_IN_FLIGHT = 4;

/** Checks the caps, reserves a slot, runs the AI call and records its tokens. */
export async function withAiAllowance<T>(
  db: Db,
  config: AiConfig,
  caller: AiCaller,
  action: AiAction,
  now: () => Date,
  run: () => Promise<{ data: T; usage: AiUsage }>,
): Promise<T> {
  checkAiAllowed(db, config, caller, action, now());
  let pending = inFlight.get(db);
  if (!pending) {
    pending = new Set();
    inFlight.set(db, pending);
  }
  if (pending.size >= MAX_AI_IN_FLIGHT || (!caller.admin && [...pending].some(
    (call) => call.action === action && (call.profileId === caller.profileId || call.ip === caller.ip),
  ))) throw new HttpError(429, "ai_busy", "An AI request is already running. Try again shortly.");
  const reservation = { profileId: caller.profileId, ip: caller.ip, action };
  pending.add(reservation);
  try {
    const { data, usage } = await run();
    recordAiCall(db, caller, action, usage, now());
    return data;
  } catch (err) {
    const usage = (err as { usage?: AiUsage }).usage;
    if (usage && (usage.inputTokens || usage.outputTokens)) recordAiCall(db, caller, action, usage, now());
    throw err;
  } finally {
    pending.delete(reservation);
  }
}
