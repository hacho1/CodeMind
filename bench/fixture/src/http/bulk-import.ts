import { palletCountFrom as readInput } from "../policy/index.ts";

export function importPalletRows(rows: readonly { id: string; units: string }[]) {
  return rows.map((row) => ({ id: row.id, units: readInput(row.units) }));
}
