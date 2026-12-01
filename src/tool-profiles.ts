export const toolProfiles = ["essential", "collaboration", "full"] as const;
export type ToolProfile = typeof toolProfiles[number];

const essential = new Set([
  "get_project_overview", "get_index_status", "search_symbols", "get_symbol_details", "get_dependencies",
  "get_dependents", "analyze_change_impact", "get_relevant_context", "get_architecture_rules",
  "check_architecture_violations", "validate_changes", "get_related_tests", "get_validation_report",
  "get_active_contract", "get_contract_details", "get_verification_gaps",
]);
const collaboration = new Set([
  "get_workspace_status", "get_project_memory", "search_project_memory", "get_project_rules", "get_active_tasks",
  "get_task_context", "get_handoff_context", "get_change_context", "check_task_conflicts", "get_relevant_context",
  "get_validation_report", "get_index_status", "record_project_decision", "start_task", "record_task_progress",
  "create_handoff", "accept_handoff", "finish_task",
  "get_active_contract", "get_contract_details", "check_contract_scope", "record_contract_statement",
  "get_arena_session", "get_review_packet", "submit_review", "submit_review_response", "get_verification_gaps",
]);

export function exposesTool(profile: ToolProfile, name: string) {
  return profile === "full" || (profile === "essential" ? essential : collaboration).has(name);
}
