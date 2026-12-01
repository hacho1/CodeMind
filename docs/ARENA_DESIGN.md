# Arena review mode integration design

Arena is planned for 0.7. A review job should be pinned to the project, approved contract revision, baseline, report, and current source fingerprint. Build the review packet from the original request, requirement IDs, observed change paths, bounded Git diff excerpts, resolved symbols and impact paths, automatic findings, and open criteria. The desktop user controls what source excerpts and task information are shared with an agent.

An independent reviewer would submit the target, requirement ID, finding, severity, location, cited evidence IDs, reproduction steps, proposed follow-up, and uncertainty. Preserve author and session identity. Treat submissions as claims until independently supported by observed facts or an explicit user judgment. A disagreement retains both submissions and the evidence each cites. Score or vote totals have no power to change the contract.

Before displaying active review conclusions, check the same revision, scope, and fingerprint. History can show outdated conclusions with the original stamp. Final decisions stay with the user. Verify real tool use and completed reviewer runs independently of configuration registration. [0.6 Evidence Model](EVIDENCE_MODEL.md)
