import { getInventory } from "../data/inventory.ts";
import { totalInventoryValue } from "../service/value.ts";

export function summary(): string {
  return "Inventory value: $" + totalInventoryValue(getInventory());
}
