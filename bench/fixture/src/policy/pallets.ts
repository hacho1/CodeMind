export function parsePalletCount(value: string): number {
  const count = Number(value.trim());
  return Number.isInteger(count) && count >= 0 ? count : 0;
}
