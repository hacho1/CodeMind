# CodeMind — GenHacks submission draft

**AI writes. AI reviews. Evidence decides. You approve.**

## What we built

CodeMind is a Windows workspace for reviewing AI-assisted changes. A developer sets what can change, what must be protected, and which checks matter. After editing, CodeMind shows the actual changed paths, architecture results, test evidence, and missing verification. The developer records the final decision.

We built this after finding a gap in our own review experiment. On three synthetic tasks, the single review surfaced all four expected issues and Arena surfaced three. The omitted item was a required test that had never run. The review packet already contained that information. That experience led us to compare the approved checks directly with saved evidence and surface missing work in the product. [Arena experiment](0.7_VALIDATION.md) · [Blind Spot Detector validation](0.8_VALIDATION.md)

## How it works

**Define** an approved change contract with allowed paths, protected files or symbols, and acceptance checks. **Develop** with those instructions and follow the observed edits. **Verify** against the current source snapshot. Open the underlying reports to see which tests ran and which requirements still need work. Arena can add an independent review when useful, while the contract and checks work locally with no agent account.

The desktop uses Electron. A bundled Node.js runtime serves a local TypeScript analysis engine and executes explicitly approved Node test files. Evidence, tasks, and judgments are stored in project-local SQLite. A project-scoped STDIO MCP integration gives an agent selected context. The UI marks stale evidence separately and scopes results to the declared requirements and recorded checks.

## Evidence and limitations

The release report records source regression tests, installed and portable execution, evidence freshness, and the update from 0.8. The Inventory walkthrough uses prepared edits for reproducibility and runs actual tests on its workspace. The comparison results above are limited to the recorded assignments. [0.9 verification](0.9_VALIDATION.md)

We used OpenAI Codex for implementation and verification work, and Codebase Memory for call-path investigation. Playwright exercised the actual app on isolated Windows profiles. [Development tool usage](AI_USAGE.md)

![Guided Workflow in the installed RC, with a required test awaiting execution](images/codemind-0.9-guided-workflow.png)

![Unified Verification in the installed RC, showing the actual change and the test approval action](images/codemind-0.9-verification.png)

## Demo script · target 2 minutes 45 seconds

| Time | Show | Narration |
| --- | --- | --- |
| 0:00–0:20 | Start CodeMind, choose **Try Demo**, and open the walkthrough. | “I want to update this screen without changing how inventory prices are calculated.” |
| 0:20–0:50 | Choose **Protect pricing** and approve the contract. Show the allowed directory and protected function's file. | “I approve the UI path and preserve the price calculation, public report, and required checks.” |
| 0:50–1:20 | Apply the prepared edit. Show the actual UI file and open **Unified Verification**. | “CodeMind compares the changed file with the approved snapshot. The Inventory test is still outstanding.” |
| 1:20–1:55 | Return to **Guided Workflow**, review the test plan, then select **Authorize and run test**. | “I can see what is about to run. After execution, the report shows the test result and why the gap was resolved.” |
| 1:55–2:25 | Inspect the evidence and choose **Accept walkthrough result**. | “These observations apply to the checks for this snapshot. I make the decision after inspecting them.” |
| 2:25–2:45 | Show the final judgment and point to the optional Arena tab. | “An independent reviewer can bring more context. The missing-test check already works from the local contract and evidence.” |

The demo script and project description are prepared for project-owner review.
