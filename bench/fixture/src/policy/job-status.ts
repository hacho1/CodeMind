export function jobStatus(code: number): string {
  switch (code) {
    case 1: return "Queued";
    case 2: return "Running";
    case 3: return "Completed";
    default: return "Unknown";
  }
}
