import { totalInventoryValue } from "./service/value.ts";

export function inventoryReport(): { total: number; currency: string } {
  return { total: totalInventoryValue(), currency: "USD" };
}
