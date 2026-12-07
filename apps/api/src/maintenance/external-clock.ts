// Preserve the normal Node/Vercel lifecycle unless an external HTTP scheduler is configured.
export function useInProcessClock(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["NODE_ENV"] !== "test" && env["DOMIGOO_EXTERNAL_CLOCKS"] !== "1";
}
