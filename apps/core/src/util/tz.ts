/**
 * Minutes to add to UTC to get wall time in `timeZone` (IANA), at `at`.
 * Positive = east of UTC (e.g. Europe/Warsaw in winter ≈ 60).
 */
export function tzOffsetMinutes(timeZone: string, at: Date = new Date()): number {
  const tz = timeZone.trim() || "UTC";
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "longOffset",
    });
    const name = dtf.formatToParts(at).find((p) => p.type === "timeZoneName")?.value;
    // "GMT", "GMT+1", "GMT+01:00", "GMT-5", "GMT-05:30"
    if (!name) return 0;
    if (name === "GMT" || name === "UTC") return 0;
    const m = name.match(/^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/i);
    if (!m) return 0;
    const sign = m[1] === "-" ? -1 : 1;
    const hours = Number(m[2]);
    const mins = Number(m[3] ?? "0");
    return sign * (hours * 60 + mins);
  } catch {
    return 0;
  }
}

export function timeSyncPayload(timeZone: string, at: Date = new Date()) {
  const tz = timeZone.trim() || "UTC";
  return {
    unixSec: Math.floor(at.getTime() / 1000),
    offsetMin: tzOffsetMinutes(tz, at),
    tz,
  };
}
