// Defensive readers for data crossing the plugin boundary (events, HTTP bodies, host responses).
export function asRecord(v: unknown): Record<string, any> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {};
}

export function asString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** One key per folder, however its path is written. */
export const dirKey = (directory: string) => directory.replace(/[\\/]+$/, "").toLowerCase();

export function asNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
