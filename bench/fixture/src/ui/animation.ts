/** The visual shimmer's retry animation is independent of dispatch backoff. */
export function retryDelay(frame: number): number {
  return frame * 125;
}
