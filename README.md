<img src="docs/images/codemind-logo.png" alt="" width="64" height="64">

# CodeMind 1.0.2

**AI writes. AI reviews. Evidence decides. You approve.** · [한국어](README.ko.md)

CodeMind is a local Windows desktop tool for approving the scope of an AI coding task, verifying the actual edits, and making an evidence-based decision. An agent can say it is done before a required test runs. CodeMind shows which declared checks have evidence and which still need attention.

![CodeMind Simple Mode with the managed Inventory walkthrough and task steps](docs/images/codemind-1.0.2-simple-en-dark.png)

## Windows builds

CodeMind 1.0.2 targets Windows x64. Public release is pending. [Release notes](docs/1.0.2_RELEASE_NOTES.md) · [Build verification and SHA-256](docs/1.0.2_VALIDATION.md) · [Installation](docs/INSTALLATION.md)

## Define · Develop · Verify

1. **Define.** Open **New task**, apply a draft template, choose actual project paths, and review the acceptance checks. Approve the scope and baseline before editing. [Smart Contract](docs/SMART_CONTRACT.md)
2. **Develop.** Use the approved instructions, see which files changed, and inspect the priority impact candidates. Connect agents through Agent Hub when needed. [MCP setup](docs/MCP_SETUP.md)
3. **Verify.** Open **Verification results** to see blocking changes and missing tests, compare code, and approve the exact run you want. Record your judgment against current evidence. [Change Contract](docs/CHANGE_CONTRACT.md) · [Unified Verification](docs/BLIND_SPOT_DETECTOR.md)

Code Map resolves TypeScript file and symbol relationships. Arena adds optional independent review, while Mindy can show current verification status and open the corresponding view. Mindy starts disabled and supports a custom PNG or 4 × 2 pose sheet. [Arena](docs/ARENA.md) · [Mindy](docs/DESKTOP_COMPANION.md)

## What was verified

Simple Mode starts on the guided task flow. Expert Mode keeps the full analysis and collaboration sidebar. Change English or Korean from Settings while the workspace is open. [Workspace modes](docs/USER_MODES.md) · [Localization](docs/LOCALIZATION.md) · [Usability evaluation](docs/USABILITY_EVALUATION.md)

On three earlier synthetic tasks, a single AI review surfaced 4/4 expected items and Arena surfaced 3/4. The omitted item was a required test whose unrun status was already in the review packet. CodeMind 0.8 surfaced that existing gap without a new model call. [0.7 comparison](docs/0.7_VALIDATION.md) · [0.8 verification](docs/0.8_VALIDATION.md) · [Benchmark history](docs/BENCHMARK.md)

## Support and quick start

The verified environment is Windows 11 x64. CodeMind includes Node.js for analysis and MCP. Git is optional for the demo and adds branch, diff and commit context to your projects. The analyzer primarily supports TypeScript. JavaScript support is experimental.

Open **CodeMind → Try Demo → Start guided demo**. Follow the Inventory request from the protected pricing contract to the observed edit, missing test, explicit test approval and final judgment. The walkthrough uses a prepared TypeScript edit and runs an actual Node test. An agent account is optional. [Quick start](docs/QUICKSTART.md) · [Demo guide](docs/DEMO_GUIDE.md)

The installer is unsigned. Windows 10 and real first-use evaluations remain unverified. Analysis applies to the selected source, declared requirements and recorded tests. Connected external agents can send data they receive to their providers. [Known limitations](docs/KNOWN_LIMITATIONS.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

Development and verification used OpenAI Codex, Codebase Memory and Playwright. The first-party license is pending. Bundled components carry their own notices. [AI use](docs/AI_USAGE.md) · [Third-party notices](THIRD_PARTY_NOTICES)

## Run from source

Use Node.js 24 or later. Run these commands in PowerShell from the repository.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start -- D:/CodeMind --test test/codemind.test.mjs --test test/phase2.test.mjs --test test/phase3.test.mjs --test test/phase4.test.mjs
```

Open the loopback URL printed in the terminal. The first argument is the project root. CodeMind reads a root `tsconfig.json` or `jsconfig.json`, TypeScript Project References and npm or pnpm workspace configuration. Pass repeatable `--test` arguments to list project-relative files that can later be approved. You can also use `npm.cmd run ui -- <project>` to run the dashboard from source. [User guide](docs/USER_GUIDE.md) · [Architecture rules](docs/ARCHITECTURE_RULES.md)

## Connect an agent

Use the repository's launcher to start a fresh Codex session with project-scoped settings.

```powershell
npm.cmd run codex:self
```

MCP defaults to read-only Full. Use Essential for analysis or Collaboration for tasks and review. The `--allow-writes` flag in Collaboration or Full enables supported collaboration writes. Reconnect the agent after updating its configuration. [MCP profiles](docs/MCP_SETUP.md)

```powershell
node dist/server.js D:/CodeMind --profile=essential
```

## Reproduce checks

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:ui
npm.cmd run test:desktop
npm.cmd run bench:analysis
node bench/impact-ranking.mjs
node bench/guardian-demo.mjs
npm.cmd run bench:context
npm.cmd run bench:performance
```

Run tests and benchmarks sequentially. The headless UI test uses the built server and Windows Chrome or Edge. Set `CODEMIND_CHROMIUM` if it needs an explicit browser path. Benchmarks write to `.codemind-bench/`. Project-local baseline, verification, index, MCP activity and SQLite records are stored in `.codemind/`.

```powershell
$env:CODEMIND_BENCH_SUITE = 'context'
$env:CODEMIND_BENCH_METHOD = 'analysis'
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

The model comparison needs an authenticated standalone Codex CLI. For results, see the benchmark history. [Benchmarks](docs/BENCHMARK.md) · [Performance measurements](docs/PERFORMANCE.md)

If Git reports `dubious ownership` on a trusted local drive without ownership metadata, use a repository-scoped setting such as `git -c safe.directory=D:/CodeMind status`.

[Architecture](docs/ARCHITECTURE.md) · [Language support](docs/LANGUAGE_SUPPORT.md) · [Roadmap](docs/ROADMAP.md)
