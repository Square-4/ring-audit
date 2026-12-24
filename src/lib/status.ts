import { decodeShieldedPoolError } from "@heliuslabs/spr/interface";

export type StepState = "works" | "fails" | "untested";
export interface StepResult {
  readonly state: StepState;
  readonly code?: number;
  readonly error?: string;
  readonly detail?: string;
}
export interface VersionResult {
  readonly version: string;
  readonly published: string;
  readonly deposit: StepResult;
  readonly transfer: StepResult;
}
export interface Status {
  readonly checkedAt: string;
  readonly program: string;
  readonly programUpdatedAt?: string;
  readonly programSlot?: number;
  readonly versions: readonly VersionResult[];
  /** One entry per day: version -> [deposit, transfer]. */
  readonly history: readonly { readonly date: string; readonly results: Record<string, [StepState, StepState]> }[];
}

/**
 * Only an answer from the chain counts. A timeout or a server error is "untested", so a bad
 * internet day never shows up as "this version is broken".
 */
export function classify(raw: { ran?: boolean; err?: unknown; message?: string } | undefined): StepResult {
  if (!raw?.ran) return { state: "untested", detail: raw?.message?.slice(0, 200) ?? "the check did not finish" };
  if (raw.err === null || raw.err === undefined) return { state: "works" };
  const inner = (raw.err as { InstructionError?: [unknown, unknown] }).InstructionError?.[1];
  const custom = (inner as { Custom?: unknown } | undefined)?.Custom;
  if (custom === undefined) {
    // AccountNotFound, InsufficientFunds and friends say something about the test wallet, not the SDK.
    return { state: "untested", detail: JSON.stringify(raw.err).slice(0, 200) };
  }
  const code = Number(custom);
  const known = decodeShieldedPoolError(code);
  if (known.kind !== "known") return { state: "untested", code, detail: `program error ${code}` };
  return { state: "fails", code, error: known.name };
}

const DAYS_KEPT = 120;

export function mergeStatus(prev: Status | undefined, next: Omit<Status, "history">): Status {
  const date = next.checkedAt.slice(0, 10);
  const results = Object.fromEntries(
    next.versions.map((v) => [v.version, [v.deposit.state, v.transfer.state] as [StepState, StepState]]),
  );
  const history = [...(prev?.history ?? []).filter((h) => h.date !== date), { date, results }]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-DAYS_KEPT);
  return { ...next, history };
}

export function versionsToCheck(time: Record<string, string>, limit = 6): { version: string; published: string }[] {
  return Object.entries(time)
    .filter(([v]) => /^\d+\.\d+\.\d+/.test(v) && !v.startsWith("0.0.0"))
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, limit)
    .map(([version, published]) => ({ version, published }));
}
