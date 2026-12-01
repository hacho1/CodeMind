# Blind Spot Detector and Unified Verification

Open **Verification → Unified Verification** after approving a Change Contract. Select the contract to see which required conditions have current evidence. Select an Arena session when you need to include its published review.

1. Make the approved changes and choose **Revalidate contract**. This records the current observations and leaves test execution pending.
2. Check **Detected verification gaps**. Start with required checks. **Inspect evidence** shows the requirement, files, observation IDs and suggested next action.
3. Use **Review approved tests** to see the approved paths. **Run approved contract tests** authorizes those Node test groups for this run. The original test files must match the approval baseline. For changed tests, use a new review and contract approval.
4. Record manual outcomes in **Change Contract**. If you decide to accept a remaining risk or hold it, open the gap and record the reason. Resolution history shows when a later report supplies direct evidence. User decisions keep the original technical result.
5. Review the report preview and download Markdown or JSON. Request and decision text can be included explicitly. Share only the intended project-relative data.

Coverage counts this contract's required checks. Optional checks, scope boundaries, failures, stale evidence and accepted exceptions have their own indicators. An API comparison describes declarations. The approved test section describes the cases collected by the Node runner. Runtime relations and impact candidates may require further analysis.

## Try the Inventory demo

Open **Try Demo → Unified Verification → Prepare missed-test demo**. CodeMind prepares an approved Inventory contract and applies a scripted change in the demo copy. The first validation leaves the test unexecuted. Inspect the gap, approve the listed regression test, and check its recorded resolution. Repeat a source edit from the **Change Contract** demo controls to inspect freshness and revalidate.

Use **Change protected pricing** to exercise the regression test against an intentional pricing defect. Select an **Arena** demo after its reviewers publish to inspect a disputed claim and a request for additional checks.

For excluded source, open the workspace overview or project settings and review its analysis scope before approving a new contract revision. Changing that scope requires a fresh baseline. [Validation and results](0.8_VALIDATION.md)
