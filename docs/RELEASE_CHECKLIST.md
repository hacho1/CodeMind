# 0.9.0 release checklist

The [validation report](0.9_VALIDATION.md) contains the observed candidates, artifact versions, checksums, release-blocker assessment, and environments. Use the exact hashes when deciding which files to release.

## Technical checks

- Exercise the guided Inventory and protected-edit examples through current verification and user judgment.
- Check source identity and policy boundaries for contract approval, approved test execution, ordinary projects, and sealed Arena content.
- Compare the 0.8 project database and registry with the same upgraded installation. Reopen before removal and verify that uninstall retains the records.
- Verify both Windows artifacts, exported checksums, runtime notices, and app version. Capture the installed UI.
- Record remaining audit advisories and the tested dependency tree. Verify the package contents separately from the build dependencies.
- Keep the existing published history and older distribution folders. Compare the backup branch with the local commit before sharing it.

## Publication decisions

- The public GitHub Release, Devpost submission, and video publication require project-owner approval. The local release notes and GenHacks copy are review drafts.
- The installer and portable build are unsigned. Windows 10, external users, code signing, and cross-provider reviews have separate verification status in the report.
- Confirm CodeMind source redistribution terms before announcing a source license. Work with relevant contributors to verify rights to apply the chosen license.

## First-party license decision

| Candidate | Practical implications |
| --- | --- |
| MIT | A short permissive license requiring the copyright and permission notice in copies or substantial portions. It has warranty and liability disclaimers. [Official MIT text](https://opensource.org/license/mit) |
| Apache-2.0 | A permissive license with an express patent grant and patent-litigation termination terms. Redistribution includes a copy of the license, relevant notices, and notices for modified files. Include applicable NOTICE attributions if one is provided. [Official Apache-2.0 text](https://www.apache.org/licenses/LICENSE-2.0) |

Both options require confirming copyright ownership and carrying forward applicable third-party notices. The repository currently lacks a first-party license. Select a candidate only after the project owner approves and contributor rights are confirmed. Review the bundled components separately. [Third-party notices](../THIRD_PARTY_NOTICES)
