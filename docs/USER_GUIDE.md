# CodeMind user guide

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

The bundled inventory demo uses real TypeScript and an intentional rule violation to exercise graphs, impact, and verification. It includes a handoff prepared by the demo fixture. **Reset demo** creates a new copy and keeps the previous demo as a local backup. The reset operation applies to CodeMind's managed demo directory.

Select English or Korean and light or dark theme in **Settings**. Code, project-provided text, compiler messages, and some technical/provider error text use their source language.
