# Inventory walkthrough

Open **Try Demo**, then select **Start guided demo** in **Guided Workflow**. CodeMind creates a local Inventory workspace with TypeScript source. The supplied edits use the demo fixture. An AI account, provider connection, or Git checkout is optional.

1. Read the request to refine the inventory display while preserving its price calculation and public report.
2. Select **Protect pricing**. Inspect the draft's `src/ui` scope and protected `src/service/value.ts`. The test file and architecture rules are also protected.
3. Select **Approve walkthrough contract** to capture the baseline and activate the approved revision.
4. Select **Apply sample TypeScript edit** to change the demo's UI source. Select **Check actual changes** to check it against the approved baseline.
5. Find **Required test not executed**. Open **Unified Verification** from the walkthrough to inspect the actual path, report, and outstanding requirement.
6. Select **Review required test** in the walkthrough. Confirm `node --test test/inventory.test.mjs` with **Authorize and run test**. Compare the case results and the resolved missing-test gap with the previous observation.
7. Select **Review verification result**, then **Accept walkthrough result** to record your decision for that snapshot.

If you close the app midway, reopen the Inventory demo from Recent Projects. It loads the saved walkthrough, contract, and observations. If the active contract revision changes, start a new scenario and review its new baseline.

## Protected edit

Select **Start protected-edit demo** and follow the same steps through **Check actual changes**. This example changes the protected pricing function. Inspect `src/service/value.ts` and its contract classification before selecting **Repair protected pricing edit**. The repair restores the sample calculation and creates a new verification result. The first report remains in contract history. Authorize the test and review the resulting source and evidence before accepting.

## Additional examples

Architecture Guardian has a separate imported dependency example. Arena offers a scripted independent review fixture. Its example reports are labeled as demo material. Open **Demo guide → Reset demo** from the Inventory workspace to create a fresh managed copy. CodeMind saves the previous copy in its local data folder as `demo-backup-*`. Custom changes in files the fixture edits require a fresh managed copy before scripted edits can proceed.

[Quick start](QUICKSTART.md) · [Troubleshooting](TROUBLESHOOTING.md)
