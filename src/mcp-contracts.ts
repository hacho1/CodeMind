import { z } from "zod";
import type { Actor } from "./collaboration.ts";
import { contractDetail, contractStatement } from "./contract-schema.ts";
import type { Contracts } from "./contracts.ts";
import type { Register } from "./mcp-collaboration.ts";

export function registerContracts(register: Register, contracts: Contracts, actor: () => Actor) {
  const result = z.object({}).passthrough();
  register("get_active_contract", "Read approved change goals, authorized paths, protections and requirement IDs. Call get_contract_details for current verification.",
    z.strictObject({ taskId: z.uuid().optional(), offset: z.number().int().min(0).max(10_000).default(0), limit: z.number().int().min(1).max(5).default(3) }),
    result, (input) => contracts.list({ ...input, activeOnly: true }));
  register("get_contract_details", "Read the current revision's summary, requirements, validation or paginated evidence. A stale report requires revalidation.",
    contractDetail.omit({ reportId: true }).extend({
      revision: z.number().int().positive(), section: z.enum(["summary", "requirements", "evidence", "validation"]).default("summary"),
    }), result, (input) => {
      const data = contracts.detail(input);
      if ("validation" in data && data.validation) return {
        ...data, validation: { ...data.validation, changes: data.validation.changes.slice(0, input.limit) },
      };
      return data;
    });
  register("check_contract_scope", "Preflight proposed project-relative paths against an approved revision. Symbol-only permissions need source comparison.",
    z.strictObject({ id: z.uuid(), revision: z.number().int().positive(), paths: z.array(z.string().trim().min(1).max(320)).min(1).max(20) }),
    result, ({ id, revision, paths }) => contracts.checkScope(id, revision, paths));
  register("record_contract_statement", "Record an unverified claim, revision proposal, or verification request. This runs no tests and changes no approval.",
    contractStatement, result, (input) => contracts.statement(input, actor()), false);
}
