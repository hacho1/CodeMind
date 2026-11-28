/** Delay in seconds, capped at one minute. */
export function retryDelay(attempt: number): number {
  return Math.min(60, 2 ** Math.max(0, Math.floor(attempt)));
}
