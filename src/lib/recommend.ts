import type { VersionResult } from "./status.ts";

/** The newest version that can both deposit and pay. */
export function versionToUse(versions: readonly VersionResult[]): VersionResult | undefined {
  return versions.find((v) => v.deposit.state === "works" && v.transfer.state === "works");
}
