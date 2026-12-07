export interface CloudRunTickTasks {
  runTick(now: Date): Promise<void>;
  advanceSubscriptions(now: Date): Promise<unknown>;
  drainNotifications(now: Date): Promise<unknown>;
}

// Outbox follows order advancement so notifications produced by a wave are eligible.
export async function runCloudTick(tasks: CloudRunTickTasks, at = new Date()): Promise<void> {
  const [orders] = await Promise.allSettled([tasks.runTick(at)]);
  // Even when one task fails, give the other independent operation a chance to run.
  const results = await Promise.allSettled([
    tasks.advanceSubscriptions(at),
    tasks.drainNotifications(at),
  ]);
  if (orders.status === "rejected" || results.some((result) => result.status === "rejected")) {
    throw new Error("Uno o más procesos programados no terminaron");
  }
}
