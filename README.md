# CodeMind

**Understand. Connect. Verify.**

CodeMind 0.4는 TypeScript 프로젝트의 코드 관계와 변경 영향을 분석하고, 프로젝트가 선언한 아키텍처 규칙을 실제 참조에 대조한다. 로컬 대시보드와 공통 MCP 서버에서 같은 인덱스를 확인한다. 에이전트가 바뀌면 현재 Git 변경과 남은 작업을 인수인계 기록에서 확인할 수 있다.

[0.4 실측 성능과 정확도](docs/PERFORMANCE.md) · [0.3 검증 결과](docs/0.3_VALIDATION.md) · [2차 실험](docs/BENCHMARK.md) · [첫 Codex 비교](docs/pilot.md)

## 실행

Node.js 24 이상과 Git이 필요하다. 저장소를 연 PowerShell에서 실행한다.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start -- D:/CodeMind --test test/codemind.test.mjs --test test/phase2.test.mjs --test test/phase3.test.mjs --test test/phase4.test.mjs
```

출력에 표시된 `http://127.0.0.1:4937`을 브라우저에서 연다. 첫 인자는 분석할 프로젝트 루트다. 루트 `tsconfig.json` 또는 `jsconfig.json`, TypeScript Project References, npm·pnpm 워크스페이스의 설정을 읽는다. `--test`는 검증에서 실행을 승인할 프로젝트 상대 경로로 생략할 수 있다. `npm.cmd run ui -- <프로젝트>`로 소스를 직접 실행할 수도 있다.

- **Overview**에서 인덱스, 패키지 참조, 모듈 순환, 최근 변경 및 보고서 상태를 본다.
- **Code Map**에서 폴더를 필터링하고 파일·심볼을 전환한다. 현재 변경과 선택한 작업의 대상을 그래프에서 확인할 수 있다.
- **Impact Analysis**에서 변경할 심볼을 선택하고 참조 위치와 영향 경로를 확인한다.
- **Live Changes**에서 감지된 파일과 브랜치 변화, 변경 전후 Diff, 심볼 및 관계 변화를 본다.
- **Change Guardian**에서 수정 전 기준점을 저장하고, 이후 새 진단과 기존 진단을 비교한다. 테스트는 화면에 표시된 검증 범위를 승인한 경우에 실행한다.
- **Architecture Guardian**에서 루트 `codemind.rules.json`을 읽고 실제 위반의 경로와 코드 위치를 확인한다. 기준점과 비교하면 새 위반과 해결된 위반을 볼 수 있다. [규칙 예제와 스키마](docs/ARCHITECTURE_RULES.md)
- **Change Inspector**에서 공개 선언, 참조 관계, 순환, 규칙 위반, Guardian의 확인 범위를 살펴본다.
- **Performance**에서 컴파일러 설정, 분석에서 제외된 소스, 마지막 갱신 시간, 저장 인덱스의 크기를 확인한다. 헤더에서 분석을 일시 중지하고 재개할 수 있다.
- **Agent Hub**에서 Codex, Claude Code, Antigravity의 프로젝트 설정과 관측된 도구 호출을 확인한다. 설정을 복사하거나 미리보기와 백업을 거쳐 적용할 수 있다.
- **Project Memory**에서 규칙, 결정, 알려진 문제를 검색하고 실제 Guardian 결과를 첨부한다.
- **Task Center**에서 목표, 담당자, 진행 상태, 예상 대상, Git 변경 및 작업 중첩 여부를 확인한다.
- **Handoff Center**에서 완료·남은 단계, 현재 근거와 저장 당시 기준점, 수신 에이전트의 수락 상태를 확인한다.
- **Context Inspector**에서 반환된 코드와 선택 근거, 제외 건수, JSON 바이트, 실제 MCP 호출을 확인한다.

## 에이전트 연결

저장소 전용 실행은 전역 설정을 수정하지 않고 새 Codex 세션에 CodeMind를 연결한다.

```powershell
npm.cmd run codex:self
```

세 에이전트에 같은 로컬 STDIO 서버를 연결한다. MCP는 기본 조회 전용이며 `--allow-writes`로 SQLite 작업 기록을 허용할 수 있다. 프로젝트 설정 및 독립형 CLI에 관한 절차는 [MCP 설정](docs/MCP_SETUP.md)에서 확인한다.

## 검증 재현

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:ui
npm.cmd run bench:analysis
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
