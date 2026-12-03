# CodeMind 1.0 release checklist

Use the artifacts and SHA-256 values in the [release notes](1.0_RELEASE_NOTES.md) and the observations in the [validation report](1.0_VALIDATION.md).

## Technical gates

- Verify the isolated source test run, headless UI, and the actual installed and portable desktop suites.
- Exercise the guided Inventory and protected-edit examples through observed changes, explicit test approval, and the user's decision. Confirm stale evidence and missing executions remain visible.
- Check contract approval, approved test execution, project isolation, sealed Arena content, and Mindy image handling. Separate the production and build audits.
- Install with a non-elevated account and run without external Node or Git on PATH. Verify records and settings after each supported upgrade, re-open the app, and check retained data after uninstall.
- Confirm the packaged app, portable archive and MCP server identify 1.0.0. Check both SHA-256 values, runtime notices, and all files being considered for upload.
- Keep historical packages and reports. The tag candidate is `v1.0.0`, pointing to the validated commit when approved.

## Owner review and public release

- Confirm the first-party rights decision below and the scope of Windows support. State that the published binaries will be unsigned unless replaced by signed builds that have been tested.
- Review the release notes and chosen hashes before publishing a GitHub Release.
- Confirm team eligibility and contribution details. The Devpost deadline is December 27, 2026 at 07:00 KST. Review the English draft, screenshots, software link and embeddable video link before submitting. [Official GenHacks rules](https://genhacks-open.devpost.com/rules)
- Approve any video publication separately. Keep participant media and test records private. See the [first-use protocol](USER_TEST_PROTOCOL.md) for a real developer evaluation.

## First-party license decision

The CodeMind source currently has no declared first-party license. Ask the project owner to confirm rights to the source, installer icon and logo, Mindy SVG, bundled Inventory demo, and all outside contributions before applying a license. Git records authorship metadata and contribution history. Confirm ownership and redistribution permission with the contributors. AI assistance is documented separately. [AI use](AI_USAGE.md) · [Third-party notices](../THIRD_PARTY_NOTICES)

The pre-release Git history lists one author identity. The README logo comes from the shipped installer icon. The earlier project record identifies Mindy's bundled SVG as created for CodeMind, and the Inventory sample is kept in the repository. Review asset provenance with the project owner before distribution. [Prior Mindy record](0.9.1_VALIDATION.md)

| Candidate | Redistribution considerations |
| --- | --- |
| MIT | Permissive terms that require the copyright and permission notice in copies or substantial portions. It includes warranty and liability disclaimers. [Official MIT text](https://opensource.org/license/mit) |
| Apache-2.0 | Permissive terms with an express patent grant and patent-litigation termination terms. Redistribution requires the license, retention of applicable notices and marking modified files. Carry the relevant NOTICE attributions when provided. [Official Apache-2.0 text](https://www.apache.org/licenses/LICENSE-2.0) |

Electron, Chromium, Node.js and npm dependencies carry their own notices. Imported PNGs stay in the user's profile. Users need permission to redistribute any artwork they choose to share with a demo or screenshot.
