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

The hardest part was preserving the difference between a passing check, an unrun check, evidence from an older snapshot, and a user's decision to accept an exception. Each has a different action in Unified Verification. The 0.8 detector exposed the missing-run information from the stored 0.7 evidence without another model call. That was a verification improvement on the given tasks. We report the scope and outcomes of the Windows build and regression tests in the release validation. [1.0 validation](1.0_VALIDATION.md) · [Historical benchmarks](BENCHMARK.md)

## Limits and what's next

Verification covers the declared requirements and observed checks. Dynamic behavior and out-of-scope code can still require tests or human review. TypeScript is the primary target. JavaScript support is experimental. The verified Windows scope is listed in the release report. First-use research, Windows 10, signing, and cross-provider review are separate items in the release checklist. [Limitations](KNOWN_LIMITATIONS.md) · [Roadmap](ROADMAP.md)

## Submission fields

- Use the development branch as the source link. [CodeMind GitHub repository](https://github.com/hacho1/CodeMind/tree/codex/mvp)
- The first repository commit is dated November 28, 2026 KST, during the competition. Confirm eligibility and team details before submission. [First commit](https://github.com/hacho1/CodeMind/commit/5ab253e) · [Official rules](https://genhacks-open.devpost.com/rules)
- Use the final Windows screenshots. [Unified Verification](images/codemind-1.0-verification.png) · [Guided Workflow](images/codemind-1.0-guided-workflow.png) · [Optional Arena review](images/codemind-1.0-arena.png)
- Review the 2:57.542 local demo master and English captions before preparing an embeddable YouTube or Vimeo link. The video uses actual 1.0 screens, a prepared edit, real tests, and synthesized local Windows English narration. [Capture and narration script](GENHACKS_DEMO_SCRIPT.md)
