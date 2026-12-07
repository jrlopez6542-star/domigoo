const countKeys = ["draft", "published", "effective", "scheduled", "retired"] as const;
type Counts = Record<(typeof countKeys)[number], number>;

export type SystemStatus = {
  checkedAt: string;
  api: "reachable";
  legalStore: { status: "reachable"; counts: Counts } | { status: "unavailable"; counts: null };
};

export function parseSystemStatus(input: unknown): SystemStatus | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const result = input as Record<string, unknown>;
  const checkedAt = result["checkedAt"];
  const legalStore = result["legalStore"];
  if (
    result["api"] !== "reachable" ||
    typeof checkedAt !== "string" ||
    !Number.isFinite(Date.parse(checkedAt)) ||
    legalStore === null ||
    typeof legalStore !== "object" ||
    Array.isArray(legalStore)
  )
    return null;
  const store = legalStore as Record<string, unknown>;
  const rawCounts = store["counts"];
  if (store["status"] === "unavailable" && rawCounts === null) {
    return { checkedAt, api: "reachable", legalStore: { status: "unavailable", counts: null } };
  }
  if (
    store["status"] !== "reachable" ||
    rawCounts === null ||
    typeof rawCounts !== "object" ||
    Array.isArray(rawCounts)
  )
    return null;
  const source = rawCounts as Record<string, unknown>;
  if (countKeys.some((key) => !Number.isSafeInteger(source[key]) || Number(source[key]) < 0)) {
    return null;
  }
  const counts = Object.fromEntries(countKeys.map((key) => [key, source[key]])) as Counts;
  if (counts.effective + counts.scheduled > counts.published) return null;
  return { checkedAt, api: "reachable", legalStore: { status: "reachable", counts } };
}
