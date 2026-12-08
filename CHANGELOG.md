# Changelog

## 1.0.2

- Add Simple Mode and retain the full Expert workspace for returning profiles. Update English or Korean without restarting the open workspace.
- Suggest existing project paths, protection and test candidates from the contract editor. Five draft templates include a read-only security scope and keep approval separate.
- Explain blockers and test authorization in plain language, remove the duplicate activation action from the Inventory walkthrough, and copy development and revision instructions in either language.
- Compare current code from verification evidence with line wrapping, visible changes and keyboard focus restoration.

[Release notes](docs/1.0.2_RELEASE_NOTES.md) · [Validation](docs/1.0.2_VALIDATION.md)

## 1.0.1

- Show protected changes, out-of-scope edits, architecture findings, failed requirements, unrun required checks, stale evidence, and pending decisions above the requirement counts. Count shared blockers once and retain technical failures after exceptions.
- Refresh Guided Workflow from the current contract, revision, and verification. Reject an action from a previously displayed step after the project or contract changes.
- Put the local MCP check in Agent Hub's main flow and explain the registration and approval needed to enable it. Keep local confirmation and external agent activity visible independently.
- Open a bounded code diff from file evidence when retained source text matches the approval and verification snapshots.
- Preserve keyboard focus when Unified Verification refreshes. Retry removal of the installed executable before continuing with Windows uninstall and stop with the installation intact if the executable remains in use.

[Release notes](docs/1.0.1_RELEASE_NOTES.md) · [Validation](docs/1.0.1_VALIDATION.md) · [Usability evaluation](docs/USABILITY_EVALUATION.md)

## 1.0.0

- Stabilized the existing Windows workflow for approving, developing and verifying changes. Retained the managed Inventory walkthrough, optional Arena review, and optional Mindy companion.
- Updated Electron to 45.6.0 and the bundled Node runtime to 24.23.0. The build verifies the runtime and matching license file. Updated affected build-only `minimatch` versions to address the pending audit advisories.
- Expanded real Electron tests for supported Mindy PNGs, malformed images, dimensions, file limits, and preservation of the previous appearance.
- Prepared Windows x64 distributions, release notes, installation guidance and GenHacks submission materials. See the validation report for observed results and environment limits.

[Release notes](docs/1.0_RELEASE_NOTES.md) · [1.0 validation](docs/1.0_VALIDATION.md)

## 0.9.1 Desktop Companion

- Added Mindy, a choice in desktop settings for viewing contract failures, required tests, evidence freshness, verification activity, and the published stage of Arena review.
- Added a transparent movable window with focus-safe startup, remembered position, three sizes, notifications and reduced motion.
- Added local import and preview for a transparent PNG or a four-by-two PNG pose sheet. Settings can restore the original cat.

[Desktop Companion guide](docs/DESKTOP_COMPANION.md)

## 0.9.0 Release Candidate

- Added the Define, Develop, and Verify workflow to the Windows desktop default workspace view. It opens the existing task, contract, analysis, and verification views using the selected project and contract.
- Added the resumable Inventory walkthrough with an actual UI edit, explicit test approval, recorded test evidence, and a final user decision. A second scenario exposes and repairs a protected pricing change in the managed demo.
- Added a request, change, test, and blocking-item summary to Unified Verification. Actions link to the code, evidence, approved test plan, revalidation, revision instructions, optional review, and exception judgment.
- Bundled the TypeScript standard declarations needed for installed and portable diagnostic checks. Updated the packaging-only `tar` dependency to 8.0.5 and documented the remaining build advisories.

[Quick start](docs/QUICKSTART.md) · [Demo](docs/DEMO_GUIDE.md) · [0.9 validation](docs/0.9_VALIDATION.md)

## 0.8.0

- Added Unified Verification with requirement-by-requirement evidence, stale results, priority groups, and actions for unresolved checks.
- Added structured per-file test-run evidence. A zero exit code without a recorded passing case in every approved file leaves the condition open.
- Linked observed architecture, file changes, runtime analysis limits, and optional published Arena reviews to the same contract snapshot.
- Added an Inventory missing-test demo, resolution and user-judgment history, JSON and Markdown export, and the read-only `get_verification_gaps` MCP tool.

[Blind Spot Detector](docs/BLIND_SPOT_DETECTOR.md) · [0.8 validation](docs/0.8_VALIDATION.md)

## 0.7.0

- Added Arena Assisted Review with independent role invitations, pinned review packets, sealed submissions, and findings linked to observed evidence.
- Added bounded cross review, user judgments, recorded exceptions, revision briefs, and JSON and Markdown reports.
- Extended Collaboration and Full MCP profiles with Arena access and submission tools. Added a scripted Inventory Arena demo.
- Added an additive SQLite index migration and Windows packaging checks. Preserved demo file line endings when reverting examples to their baseline.

[Arena](docs/ARENA.md) · [0.7 validation](docs/0.7_VALIDATION.md)

## 0.6.0

- Added desktop Change Contract drafts, revision approval and activation, requirements, and recorded user decisions.
- Verify project-relative scope and protected content with baseline file hashes and compiler declarations. Reuse Guardian, TypeScript diagnostics, and explicitly approved Node tests.
- Retain requirement-linked observations, unverified agent statements, manual decisions, and history with source freshness and coverage information.
- Added contract overview, evidence and scope tools to the existing MCP profiles, plus opt-in statement recording for collaboration.
- Linked contracts to existing tasks and handoffs. Added scripted Inventory scenarios and reviewable Markdown and JSON export.
- Build Windows artifacts into version-specific folders. Existing workspace data uses an additive SQLite index migration.

[Change Contract](docs/CHANGE_CONTRACT.md) · [0.6 validation](docs/0.6_VALIDATION.md)

## 0.5.0

- Added a Windows x64 desktop app, per-user NSIS installer and portable archive. The distribution includes its own Node runtime.
- Added first-run project selection, configuration preflight, recent projects, scope settings, and index and recovery status.
- Added desktop Agent Hub registration and an independent local stdio probe. Registration remains scoped to the selected project.
- Added English and Korean core UI, light and dark themes, grouped navigation and graph zoom and history.
- Added Guardian rule editing with preview, templates and backups, compiler compatibility information, and handoff copy actions.
- Added a reusable inventory demo with a real rule fix, Node tests and a prepared handoff.

[Windows installation](docs/INSTALLATION.md) · [0.5 validation](docs/0.5_VALIDATION.md)

## Earlier versions

[0.4.1 performance and precision](docs/0.4.1_VALIDATION.md) · [0.4 performance](docs/PERFORMANCE.md) · [0.3 collaboration](docs/0.3_VALIDATION.md) · [Earlier benchmarks](docs/BENCHMARK.md)
