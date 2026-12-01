import { getInventory } from "../data/inventory.ts";
import type { StockItem } from "../types.ts";

export function totalInventoryValue(items: readonly StockItem[] = getInventory()): number {
  return items.reduce((total, item) => total + item.count * item.unitPrice, 0);
}

export function inventoryValueForDisplay(): number {
  return totalInventoryValue();
}
