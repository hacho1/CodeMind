# Blind Spot Detector integration design

Blind Spot Detector is planned for 0.8. Its starting input is the current approved contract, report, and evidence stamps. Surface mandatory requirements without adequate evidence, unexecuted or invalidated tests, code outside the analyzed scope, unresolved relations, stale reports, manual decisions still open, conflicting reviewer claims, API signatures with untested behavior, and accepted exceptions.

For each gap, preserve the requirement ID, evidence IDs, reason, checked scope, and next candidate verification step. Report which results are observable on the current snapshot. An unresolved runtime edge or unchanged public signature can motivate a new test or inspection. Code outside the declared contract or analyzed environment can contain additional gaps.

0.6 exposes per-condition states, freshness, and change coverage. Arena 0.7 adds per-Finding evidence, disagreement and author, reviewer `unchecked` notes, test execution, and desktop decision events. Carry the original `stamp` and source type into each identified gap. Respect independent report visibility before publication. Further discovery and prioritization are planned for 0.8. [Evidence Model](EVIDENCE_MODEL.md)
