# CodeMind user guide

## Define, Develop, Verify

- In **Settings → Workspace mode**, choose a guided Simple Mode or the full Expert Mode. **Home → New task** uses the same contracts and approvals as the expert editor. Templates suggest checks, and candidate search validates paths against the project. [Workspace modes](USER_MODES.md) · [Smart Contract](SMART_CONTRACT.md)
- **Define** opens Task Center and the contract builder. Save a task if you need a shared work record. Draft the goal, allowed edit locations, protected files or symbols, and verification criteria. Review the baseline, approve the draft, and activate the approved revision.
- **Develop** shows running MCP sessions observed for this project and changes against the selected contract. Copy the contract instructions when the agent is ready. Use Code Map and Impact Analysis to investigate related symbols and Live Changes for source diffs.
- **Verify** opens the selected contract in Unified Verification. Review the original request, changed paths, required checks, and actual test execution. Approve the displayed test plan before running it. Review architecture, current evidence, and optional published Arena findings. Record the final decision in Change Contract. A recorded exception keeps the evidence and technical status.

The workspace uses saved contracts and verification reports when it reopens. The selector lets you choose a recent contract. If inputs change, refresh or revalidate to compare the new snapshot. A verification result covers the checks recorded for its source snapshot. [Change Contract](CHANGE_CONTRACT.md) · [Unified Verification](BLIND_SPOT_DETECTOR.md)

## Workspaces and scope

Select a project directory and review the compiler settings, file types and dependencies. A workspace may contain more than one package. Open **Analysis scope** to select a compiler configuration or enter exclusions one per line. The status bar identifies partial analysis and reports actual file, symbol, relationship and memory measurements once available. Open **Performance** for details on exclusions, timing and cache reuse.

Recent entries can be renamed, favorited or removed. Use **Locate** for a project that moved. The existing workspace contents, loaded settings and records go with the folder. Agent registration still points to its old absolute path until you update it.

The dashboard uses the bundled TypeScript compiler. Overview and Change Guardian show the analyzer version, the installed project version if found, and which configurations and references were in scope. A project's compiler can differ in version or invocation, which changes diagnostic counts. Select a smaller scope if the Worker reaches its memory limit.

## Graph and architecture

Filter Code Map by folder, relationship type, graph depth, active changes, selected task or latest impact. Use **Symbols** or **Files** to set navigation granularity. Select a node to recenter, use **Previous selection** to return, or change zoom and use **Fit** to restore the initial view. The inspector links resolved evidence to its source line.

In Architecture Guardian, **Edit rules** lets you add a disabled template and review or adjust its paths before enabling it. Edit `enabled` and `except` in the proposed JSON. Preview validates the schema and shows before and after. Saving the reviewed version creates a backup of existing content. A concurrent file change requires a fresh preview. [Rule schema and examples](ARCHITECTURE_RULES.md)

Save a Change Guardian baseline to see new, existing and resolved architecture violations. Existing import analysis is limited to relationships the engine can resolve. Review unresolved entries and approve the exact listed Node tests to run behavioral checks.

## Collaboration and demo

In Task Center, record the goal, owner, completed and remaining work, affected files, notes and verification. Open Handoff Center for the saved packet, its ID, recipient instructions, acceptance, and warnings about newer code. Acceptance and Guardian evidence are recorded separately from model completion.

The bundled Inventory walkthrough uses actual TypeScript edits and Node tests. Start the normal or protected-edit scenario in **Guided Workflow**. The workspace also includes an architecture example and an optional Arena fixture. **Reset demo** creates a new managed copy and keeps the previous demo as a local backup. [Demo scenarios and reset](DEMO_GUIDE.md)

Select English or Korean and light or dark theme in **Settings**. The open project's selection and draft remain in the workspace when settings change. Code, project-provided text, compiler messages, and some technical/provider error text use their source language. [Localization](LOCALIZATION.md)

[Troubleshooting and data recovery](TROUBLESHOOTING.md)
