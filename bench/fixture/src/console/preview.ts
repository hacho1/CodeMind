import * as adapters from "../adapters.ts";

export function loadPreview(raw: string) {
  return `${adapters.unitsInLoad(raw)} pallets`;
}
