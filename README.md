# CodeMind

**AI writes. AI reviews. Evidence decides. You approve.** · [한국어](README.ko.md)

CodeMind is a Windows desktop workspace for defining what a coding agent may change, checking its work against evidence, and deciding what still needs verification. It analyzes TypeScript and experimentally supports JavaScript with a compatible compiler configuration.

- Start in **Guided Workflow**. **Define** the task and approve its contract, **Develop** with the approved instructions and actual change list, then **Verify** the evidence and record your decision.
- Explore compiler-resolved file and symbol relationships in **Code Map**. Use **Impact Analysis** to review prioritized changes before editing.
- Define allowed paths, protected code, and acceptance criteria in **Change Contract**. Approve a baseline, review observed edits and verification results, and record your final decision. [Change Contract guide](docs/CHANGE_CONTRACT.md)
- Open **Unified Verification** to find missing tests, outdated evidence, analysis limits, and manual checks for each requirement. It works with a Change Contract and no model connection. [Blind Spot Detector guide](docs/BLIND_SPOT_DETECTOR.md)
- Use **Arena** when an independent review is useful. Its published findings can appear beside the contract evidence in Unified Verification. [Arena guide](docs/ARENA.md)
- Capture a baseline and compare diagnostics and user-defined architecture rules. Run listed Node tests after explicit approval.
- Register CodeMind in **Agent Hub** using a project-scoped MCP profile. Keep rules, decisions, tasks, and handoffs with the project.

### Install and open a project

The Windows x64 package targets Windows 10/11. The release build has been exercised on Windows 11. It includes Node.js for analysis and MCP. Git enables branch, diff, and commit context. Static analysis and the bundled demo work without Git.

Run `CodeMind-0.9.1-Setup-x64.exe` from the prepared package. Launch **CodeMind** from Start and choose **Open Project** or **Try Demo**. In the Inventory walkthrough you can apply a TypeScript edit, see a missing test, approve its execution, and review the outcome without connecting an agent. [Installation](docs/INSTALLATION.md) · [Quick start](docs/QUICKSTART.md) · [Demo guide](docs/DEMO_GUIDE.md)

To see the current status on your desktop, enable **Mindy** in **Settings → Desktop Companion**. Import a transparent PNG or a pose sheet to use your own character. [Desktop Companion guide](docs/DESKTOP_COMPANION.md) · [0.9.1 validation](docs/0.9.1_VALIDATION.md)

![CodeMind 0.9 Unified Verification showing a required Inventory test awaiting execution](docs/images/codemind-0.9-verification.png)

In a trusted project, choose **Agent Hub**, select your agent, review the registration, and run **Verify local MCP**. Open a new session in the agent to check provider-side tool use. Connected agents can send the data they receive to their providers. [MCP connection guide](docs/MCP_SETUP.md)

On the 0.4.1 synthetic 72-file task, the analyzer found all 19 required files. Of its 21 priority candidates, 19 were required. The holdout priority list had four correct candidates out of six. Earlier Codex comparisons observed the same number of missed edits. In 0.6, the 20 defined contract scenarios matched their expected outcomes, and one independent Codex run used the contract tools and edited only an authorized UI file. [0.6 validation](docs/0.6_VALIDATION.md) · [0.4.1 measurements](docs/0.4.1_VALIDATION.md) · [0.5 validation](docs/0.5_VALIDATION.md) · [Known limitations](docs/KNOWN_LIMITATIONS.md)

The repository currently has no separate first-party license. Bundled components carry their own licenses. [Third-party notices](THIRD_PARTY_NOTICES)

In the three 0.7 trial cases, the single review surfaced all four expected issues and Arena surfaced three. The omitted item was a required test run that the review packet already showed as unverified. The 0.8 detector surfaces that gap from the stored evidence without calling a model. [0.7 validation](docs/0.7_VALIDATION.md) · [0.8 validation](docs/0.8_VALIDATION.md)

[0.9 validation](docs/0.9_VALIDATION.md) · [Release checklist](docs/RELEASE_CHECKLIST.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

[0.4 performance](docs/PERFORMANCE.md) · [0.3 validation](docs/0.3_VALIDATION.md) · [Benchmark history](docs/BENCHMARK.md)

## 소스에서 실행

Node.js 24 이상과 Git이 필요하다. 저장소를 연 PowerShell에서 실행한다.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start -- D:/CodeMind --test test/codemind.test.mjs --test test/phase2.test.mjs --test test/phase3.test.mjs --test test/phase4.test.mjs
```

출력에 표시된 `http://127.0.0.1:4937`을 브라우저에서 연다. 첫 인자는 분석할 프로젝트 루트다. 루트 `tsconfig.json` 또는 `jsconfig.json`, TypeScript Project References, npm·pnpm 워크스페이스의 설정을 읽는다. `--test`는 검증에서 실행을 승인할 프로젝트 상대 경로로 생략할 수 있다. `npm.cmd run ui -- <프로젝트>`로 소스를 직접 실행할 수도 있다.

- **Overview**에서 인덱스, 패키지 참조, 모듈 순환, 최근 변경 및 보고서 상태를 본다.
- **Code Map**에서 폴더를 필터링하고 파일·심볼을 전환한다. 현재 변경과 선택한 작업의 대상을 그래프에서 확인할 수 있다.
- **Impact Analysis**에서 심볼과 변경 유형을 선택한 뒤 우선 검토와 전체 후보를 전환하고 근거 위치를 확인한다.
- **Live Changes**에서 감지된 파일과 브랜치 변화, 변경 전후 Diff, 심볼 및 관계 변화를 본다.
- **Change Guardian**에서 수정 전 기준점을 저장하고, 이후 새 진단과 기존 진단을 비교한다. 테스트는 화면에 표시된 검증 범위를 승인한 경우에 실행한다.
- **Change Contract**에서 허용 경계와 보호 대상을 승인하고 기준점 이후의 실제 변경, 조건별 근거, 사용자 판단을 확인한다.
- **Architecture Guardian**에서 루트 `codemind.rules.json`을 실제 의존 관계와 대조한다. 기준점과 비교해 새로 생긴 위반, 기존 위반, 해결된 위반을 확인한다. [규칙 예제와 스키마](docs/ARCHITECTURE_RULES.md)
- **Change Inspector**에서 공개 선언, 참조 관계, 순환, 규칙 위반, Guardian의 확인 범위를 살펴본다.
- **Performance**에서 컴파일러 설정, 분석에서 제외된 소스, 마지막 갱신 시간, 저장 인덱스의 크기를 확인한다. 헤더에서 분석을 일시 중지하고 재개할 수 있다.
- **Agent Hub**에서 Codex, Claude Code, Antigravity의 프로젝트 설정과 관측된 도구 호출을 확인한다. 설정을 복사하거나 미리보기와 백업을 거쳐 적용할 수 있다.
- **Project Memory**에서 규칙, 결정, 알려진 문제를 검색하고 실제 Guardian 결과를 첨부한다.
- **Task Center**에서 목표, 담당자, 진행 상태, 예상 대상, Git 변경 및 작업 중첩 여부를 확인한다.
- **Handoff Center**에서 완료·남은 단계, 현재 근거와 저장 당시 기준점, 수신 에이전트의 수락 상태를 확인한다.
- **Context Inspector**에서 요약·근거·코드 수준을 선택하고 근거, 제외 건수, 실제 조회 시간과 JSON 바이트를 확인한다.

## 에이전트 연결

저장소 전용 실행은 전역 설정을 수정하지 않고 새 Codex 세션에 CodeMind를 연결한다.

```powershell
npm.cmd run codex:self
```

MCP는 기본 Full 조회 전용이다. 분석 중심의 Essential과 작업 중심의 Collaboration을 선택할 수 있다. Collaboration 또는 Full에서 `--allow-writes`로 작업 기록과 인수인계를 활성화한다. 변경을 적용한 후 에이전트를 다시 연결한다. [MCP 프로필 및 설정](docs/MCP_SETUP.md)

```powershell
node dist/server.js D:/CodeMind --profile=essential
```

## 검증 재현

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:ui
npm.cmd run test:desktop
npm.cmd run bench:analysis
node bench/impact-ranking.mjs
node bench/guardian-demo.mjs
npm.cmd run bench:context
npm.cmd run bench:performance
```

UI 테스트는 빌드된 서버를 사용한다. Windows Chrome 또는 Edge가 감지되지 않으면 Chromium 실행 파일 경로를 `CODEMIND_CHROMIUM`으로 지정한다. 실험 결과는 `.codemind-bench/`에 저장한다. 기준점, 검증, 인덱스, MCP 활동, `collaboration.sqlite`는 대상 프로젝트의 `.codemind/`에 둔다.

```powershell
$env:CODEMIND_BENCH_SUITE = 'context'
$env:CODEMIND_BENCH_METHOD = 'analysis'
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

실제 비교에는 로그인된 독립형 Codex CLI가 필요하다. 모델 비교, 정답이 고정된 정확도 검사, 저장 인덱스 재사용의 측정 결과를 볼 수 있다. [벤치마크 이력](docs/BENCHMARK.md) · [0.4 성능 측정](docs/PERFORMANCE.md)

파일 소유권을 기록하지 않는 드라이브에서 Git이 `dubious ownership`을 표시하면 대상 경로를 지정해 실행한다. 예를 들어 `git -c safe.directory=D:/CodeMind status`로 확인할 수 있다.

[아키텍처와 자체 점검](docs/ARCHITECTURE.md) · [언어 지원](docs/LANGUAGE_SUPPORT.md) · [확인된 한계](docs/KNOWN_LIMITATIONS.md) · [로드맵](docs/ROADMAP.md) · [AI 사용 및 의존성](docs/AI_USAGE.md)
