import { unitsInLoad } from "../../src/adapters.ts";

export function warehouseReceipt(raw: string) {
  return { accepted: true, units: unitsInLoad(raw) };
}
