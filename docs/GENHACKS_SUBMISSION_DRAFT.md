# CodeMind · GenHacks submission draft

**One-line pitch**

Define what AI can change, verify the actual edits and tests, and keep the last decision with the developer.

**Track**

AI, Agentic Systems, Cybersecurity, and Dev Tools

**AI writes. AI reviews. Evidence decides. You approve.**

## Inspiration

An agent can report a task complete while a required test has never run. We encountered this in our own review experiment. On three synthetic tasks, a single AI review surfaced all four expected issues and Arena surfaced three. The omitted item was a required test that the review packet already showed as outstanding. We built the Blind Spot Detector to surface that existing evidence directly, even when no reviewer calls it out. [Arena experiment](0.7_VALIDATION.md) · [Blind Spot Detector validation](0.8_VALIDATION.md)

## What it does

CodeMind is a local Windows development tool for reviewing AI-assisted changes.

- **Define** what can change, what must be protected, and what must be checked. Approve the change contract before work starts.
- **Develop** with the approved instructions. Follow the actual changed paths and review the file and symbol relationships that may be affected.
- **Verify** the current source snapshot. See observed violations, checks that ran, checks that are still missing, and evidence that needs refreshing. Approve the listed tests, inspect the results, and record your decision.

Arena can add independent review and keeps a review claim linked to its source. The contract, tests, and missing-check detection work without an AI account. Mindy is an optional desktop status window that opens the relevant view.

## How we built it

Electron runs the Windows app. Bundled Node.js runs the TypeScript analysis engine and explicitly approved Node tests. The compiler resolves file, symbol, and module relationships, while SQLite stores project evidence and user decisions. Project-scoped STDIO MCP supplies context to connected agents. The interface ties results to the contract revision and source fingerprint so it can flag stale evidence.

We used OpenAI Codex for implementation and verification, Codebase Memory for source investigation, and Playwright to exercise isolated Windows profiles. The competition demo uses CodeMind's bundled Inventory example and a prepared TypeScript edit. Its Node test really runs when the user approves it. No live model is needed in the demo. Electron, Node.js, TypeScript, the MCP TypeScript SDK, Zod, smol-toml, and yaml are third-party components. electron-builder and NSIS produce the Windows packages. [AI use](AI_USAGE.md) · [Third-party notices](../THIRD_PARTY_NOTICES)

## Challenges and results

The hardest part was preserving the difference between a passing check, an unrun check, evidence from an older snapshot, and a user's decision to accept an exception. The 0.8 detector exposed the missing-run information from the stored 0.7 evidence without another model call.

We used three fictional developer roles to explore the real Windows app from fresh profiles. The tasks exposed a protected edit that was hard to notice in the summary, an outdated approval step, and detours to local MCP checks and code diffs. In 1.0.1, the summary shows actual blockers above the requirement totals. The guide follows the approved revision, and the Evidence view opens the recorded file change when matching source is available. These walkthroughs used AI roles. A study with human participants is pending. [1.0.1 validation](1.0.1_VALIDATION.md) · [Usability evaluation](USABILITY_EVALUATION.md) · [Historical benchmarks](BENCHMARK.md)

## Limits and what's next

Verification covers the declared requirements and observed checks. Dynamic behavior and out-of-scope code can still require tests or human review. TypeScript is the primary target. JavaScript support is experimental. The verified Windows scope is listed in the release report. First-use research, Windows 10, signing, and cross-provider review are separate items in the release checklist. [Limitations](KNOWN_LIMITATIONS.md) · [Roadmap](ROADMAP.md)

## Submission fields

- Use the development branch as the source link. [CodeMind GitHub repository](https://github.com/hacho1/CodeMind/tree/codex/mvp)
- The first repository commit is dated November 28, 2026 KST, during the competition. Confirm eligibility and team details before submission. [First commit](https://github.com/hacho1/CodeMind/commit/5ab253e) · [Official rules](https://genhacks-open.devpost.com/rules)
- Use the 1.0.1 Windows screenshots. [Unified Verification](images/codemind-1.0.1-verification-blocked.png) · [Guided Workflow](images/codemind-1.0.1-guided-ko-light.png) · [Verified code diff](images/codemind-1.0.1-verification-diff.png)
- Review the 2:57.542 local 1.0.1 demo and English captions before preparing an embeddable YouTube or Vimeo link. The verification, test evidence, Mindy navigation and closing footage show 1.0.1. The remaining scenes use 1.0.0 footage and the original narration is retained. The demo shows a prepared edit and a real approved test run. [Verification and video record](1.0.1_VALIDATION.md) · [Capture script](GENHACKS_DEMO_SCRIPT.md)
- The 1.0.0 submission draft remains in its original commit. [Archived draft](https://github.com/hacho1/CodeMind/blob/4c37db0/docs/GENHACKS_SUBMISSION_DRAFT.md)
