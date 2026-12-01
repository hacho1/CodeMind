# Evidence model

An evidence item has a generated `id` and a scope stamp of `projectId`, `contractId`, `contractRevision`, `requirementId`, `taskId` (optional), `baselineId`, and `fingerprint`. The fingerprint binds it to the observed source, compiler inputs, Git position, and analysis scope. A claim without a tool observation has a null fingerprint. The report records its own ID, result rows linking evidence IDs, changed paths, coverage gaps, status, and capture time.

| Provenance | Producer | Effect |
| --- | --- | --- |
| `observed` | File hashes and their deltas, Git metadata, compiler, Architecture Guardian, or approved Node execution | Can support an automatic verdict within the checked boundaries |
| `agent-claim` | A named MCP client session with recording permission | Persists as an unverified statement or request |
| `user-judgment` | A desktop user acting on a current manual condition | Can resolve that manual condition for the report's exact source fingerprint |

Each item specifies `kind`, `method`, `at`, `status`, `paths`, and `summary`. Where available, the record includes `line`, `column`, `symbol`, `ruleId`, `findingId`, methodology limits, and facts such as a TS code, a Guardian finding ID, or test execution details. Report-level `fresh` is calculated on read. `recordedOutcome` retains the original verdict when the displayed outcome becomes `stale`. A final user decision refers to the report ID, and a user exception carries its own reason. An exception does not rewrite evidence or make a failed condition pass.

Project Memory, Tasks, Handoffs, and new contract records share the project's SQLite `records` table. The schema marker remains `1` because the migration is additive. A partial index over contract record types links their revision, baseline, report, and event history. The mutable head uses compare-and-swap with the store record version. That version is distinct from the user-approved contract revision. Approval, comparison reports, and decision events retain their revision association.

For integrations, use the complete scope stamp, the report ID, and the result's evidence IDs. A bare matching title, path, severity, or textual agent assertion is insufficient to reattach evidence. Pagination and coverage gaps remain part of the interface. [Arena design](ARENA_DESIGN.md) · [Blind Spot Detector design](BLIND_SPOT_DESIGN.md)

## Arena in 0.7

An Arena Finding includes an Arena Session ID, a pinned report, an immutable submission and author, a requirement ID, and a proposed severity. Citations resolve in the frozen report. The verifier exposes `status`, `reason`, and `observedIds` for a typed assertion. Responses, related claims, and user severity judgments remain separate records. The desktop snapshot exposes `fresh`, historical status, original reports and responses, and verification coverage. Authorized MCP participants can read published verification with `get_arena_session`. [Arena architecture](ARENA_DESIGN.md)

## Unified Verification in 0.8

Coverage keeps the recorded verdict and a current verdict. A result row can be credited only with matching project, contract, requirement, revision, report, approval baseline, scope and source inputs. Evidence from a user review is credited to the manual condition. Each test group stores observed structured case counts for the exact approved files. A legacy zero exit code with missing case counts remains available as historical evidence.

The detector links each gap to its current stamp and a stable identity within the approved revision. History includes discovery, resolution with a report and linked evidence, and user judgments. Review claims remain under the Arena publication policy. [Blind Spot Detector design](BLIND_SPOT_DESIGN.md)
