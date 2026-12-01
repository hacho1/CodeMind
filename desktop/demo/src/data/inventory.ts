import type { StockItem } from "../types.ts";

const inventory: StockItem[] = [
  { sku: "lamp", count: 3, unitPrice: 25 },
  { sku: "shelf", count: 2, unitPrice: 45 },
];

export function getInventory(): readonly StockItem[] {
  return inventory;
}
