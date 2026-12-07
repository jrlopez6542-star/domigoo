export function secondsLeft(expiresAt: string, now: number): number {
  const expiry = Date.parse(expiresAt);
  return Number.isFinite(expiry) ? Math.max(0, Math.ceil((expiry - now) / 1_000)) : 0;
}

export function offerCountdown(expiresAt: string, now: number): string {
  const remaining = secondsLeft(expiresAt, now);
  return [Math.floor(remaining / 60), remaining % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

export function sortLiveOffers<T extends { expiresAt: string }>(offers: T[], now: number): T[] {
  return offers
    .filter((offer) => secondsLeft(offer.expiresAt, now) > 0)
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

type AlertMark = { firstAt: number; repeated: boolean; answered: boolean };

export class OfferAlerts {
  private readonly seen = new Map<string, AlertMark>();

  answer(id: string): void {
    const mark = this.seen.get(id);
    if (mark) mark.answered = true;
  }

  step(ids: readonly string[], now: number): Array<"new" | "repeat"> {
    const notices: Array<"new" | "repeat"> = [];
    for (const id of ids) {
      const mark = this.seen.get(id);
      if (!mark) {
        this.seen.set(id, { firstAt: now, repeated: false, answered: false });
        notices.push("new");
      } else if (!mark.answered && !mark.repeated && now - mark.firstAt >= 60_000) {
        mark.repeated = true;
        notices.push("repeat");
      }
    }
    return notices;
  }
}

/** Poll serially, run immediately on start and silence callbacks after pausing. */
export function startSerialPoll(
  task: (active: () => boolean) => Promise<void>,
  interval: number,
  onError: (error: unknown) => void,
): () => void {
  let running = true;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = async () => {
    try {
      await task(() => running);
      failures = 0;
    } catch (error) {
      if (running) onError(error);
      failures += 1;
    }
    if (running) timer = setTimeout(() => void loop(), interval * 2 ** Math.min(failures, 3));
  };
  void loop();
  return () => {
    running = false;
    if (timer !== undefined) clearTimeout(timer);
  };
}
