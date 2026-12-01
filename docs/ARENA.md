# Arena Review Mode

Arena ties independent coding reviews to an approved Change Contract and an observed worktree. A builder describes the implementation. Reviewers inspect the same frozen packet and submit structured findings. The user compares those claims with observed evidence and records the next decision.

## Start an assisted review

1. Approve a Change Contract, make the intended edits, and validate the current sources. Run listed project Node tests when you approve their execution.
2. Select **Review in Arena** from the contract report, or open **Collaboration → Arena → New arena review**. Choose a builder and a required reviewer. Set the wait and discussion limits. Source and Git excerpts are opt-in.
3. Select **Inspect shared packet** to review what participants can read. Copy a separate private invitation for each participant. In **Agent Hub**, select the Collaboration or Full MCP profile and allow writes for agents who will submit. Open independent sessions and share one set of instructions per participant.
4. The builder submits an implementation summary. Reviewers read the same frozen packet and submit independently. Report bodies remain sealed. Publication happens when all required reviewers submit. **End wait and publish** records an early publication with the user's reason.
5. In Cross Review, every reply links to a Finding ID. Review its location, citations, and uncertainty. Choose **Review evidence and decide** to accept, accept an exception, request revisions or other checks, hold, or cancel.

An optional reviewer can submit while required reviewers are pending. An invitation can be renewed when a participant's MCP connection has closed. Past submissions retain the original authors and connections.

## Interpret results

**Confirmed** means the verifier corroborated the structured assertion, such as an indexed signature change or the exit code of an approved test group. **Contradicted** requires a matching observation such as an unchanged file hash. Code locations, unrelated tests, and agreement provide context. Semantic claims can remain **Unverified** or **Inconclusive**. Proposed severity and the user's severity judgment are individually recorded.

The session pins the project, contract, baseline and report IDs, scope, and fingerprint. Edits make earlier evidence **Stale**. **Show revision instructions** lists confirmed findings, protections, and open claims separately. Validate the changed contract inputs and choose **Start follow-up from a new report**. The old record remains in history.

## Try the Inventory demo

Open **Try Demo → Arena → Prepare Inventory review demo**. The test checkbox authorizes the listed Node command. Scripted source changes demonstrate a protected API change, an architecture violation and a pricing defect. Publish the submissions, then request a revision and use **Repair demo and open follow-up**. The submissions carry a **Demo fixture** label.

Export JSON or Markdown from **Preview final report** after publication. Review text, relative paths, facts, and decisions are included. Invitations and raw captured excerpts are omitted. [MCP setup](MCP_SETUP.md) · [Validation](0.7_VALIDATION.md)
