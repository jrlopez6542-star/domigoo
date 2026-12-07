import { useInProcessClock } from "../maintenance/external-clock.js";
import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ExpirationRepository } from "./expiration.repository.js";

const MINUTE_MS = 60_000;

@Injectable()
export class OrderClock implements OnModuleInit, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly expirations: ExpirationRepository) {}

  onModuleInit(): void {
    if (!useInProcessClock()) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runTick().catch(() => undefined);
    }, MINUTE_MS);
    this.timer.unref();
  }

  async runTick(now = new Date()): Promise<void> {
    await this.expirations.expireStale(now);
    await this.expirations.advanceWaves(now);
  }

  onModuleDestroy(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
    }
  }
}
