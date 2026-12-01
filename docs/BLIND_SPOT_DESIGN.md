# Blind Spot Detector integration design

Blind Spot Detector is planned for 0.8. Its starting input is the current approved contract, report, and evidence stamps. Surface mandatory requirements without adequate evidence, unexecuted or invalidated tests, code outside the analyzed scope, unresolved relations, stale reports, manual decisions still open, conflicting reviewer claims, API signatures with untested behavior, and accepted exceptions.

For each gap, preserve the requirement ID, evidence IDs, reason, checked scope, and next candidate verification step. Report which results are observable on the current snapshot. An unresolved runtime edge or unchanged public signature can motivate a new test or inspection. Code outside the declared contract or analyzed environment can contain additional gaps.

0.6 already exposes per-condition `unverified`, `inconclusive`, `manual-review`, and `stale` states, report freshness, and change coverage. Cross-review synthesis and broader discovery are part of the planned 0.8 work. [0.6 Evidence Model](EVIDENCE_MODEL.md)
