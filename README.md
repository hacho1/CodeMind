# CodeMind

**Understand. Connect. Verify.**

CodeMind를 연결한 Codex가 연관 코드의 수정 누락을 줄이는지 검증하는 TypeScript 개발 도구다. 컴파일러에 근거한 변경 영향 분석, 실시간 변경 기록, 기준점 검증을 로컬 화면과 MCP로 제공한다.

[첫 Codex 비교 실험](docs/pilot.md) · [2차 분석 정확도와 실험 결과](docs/BENCHMARK.md)

## 실행

Node.js 24 이상과 Git이 필요하다. 저장소를 연 PowerShell에서 실행한다.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start -- D:/CodeMind --test test/codemind.test.mjs --test test/phase2.test.mjs
```

출력에 표시된 `http://127.0.0.1:4937`을 브라우저에서 연다. 첫 인자는 분석할 프로젝트 폴더다. `--test`는 검증에서 실행을 승인할 수 있는 프로젝트 상대 경로이며 생략할 수 있다. 폴더에는 `tsconfig.json`이 있어야 한다. `npm.cmd run ui -- <프로젝트>`로 소스를 직접 실행할 수도 있다.

- **Overview**에서 인덱스, 패키지 참조, 모듈 순환, 최근 변경 및 보고서 상태를 본다.
- **Code Map**에서 파일·심볼을 검색하고, 그래프 노드의 직접·간접 관계와 소스를 탐색한다.
- **Impact Analysis**에서 변경할 심볼을 선택하고 참조 위치와 영향 경로를 확인한다.
- **Live Changes**에서 감지된 파일과 브랜치 변화, 변경 전후 Diff, 심볼 및 관계 변화를 본다.
- **Change Guardian**에서 수정 전 기준점을 저장하고, 이후 새 진단과 기존 진단을 비교한다. 테스트는 화면에 표시된 검증 범위를 승인한 경우에 실행한다.
- **Agent Bridge**에서 실제 MCP 클라이언트와 도구 호출 내역을 확인한다.

## Codex 연결

저장소 전용 실행은 전역 설정을 수정하지 않고 새 Codex 세션에 CodeMind를 연결한다.

```powershell
npm.cmd run codex:self
```

프로젝트 설정을 사용하는 경우 신뢰가 적용된 새 세션에서 [.codex/config.toml](.codex/config.toml)을 읽는다. 별도 프로젝트 연결과 독립형 실행 파일 설정은 [MCP 설정](docs/MCP_SETUP.md)을 따른다.

## 검증 재현

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:ui
npm.cmd run bench:analysis
```

UI 검증은 빌드된 서버를 사용한다. Windows Chrome 또는 Edge가 감지되지 않으면 Chromium 실행 파일 경로를 `CODEMIND_CHROMIUM`으로 지정한다. 실험 결과는 `.codemind-bench/`, 기준점·검증·MCP 활동 기록은 대상 프로젝트의 `.codemind/`에 보관된다.

```powershell
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

실제 Codex 비교에는 독립형 Codex CLI 로그인과 실행 파일이 필요하다. 동일한 요청과 시작 Git 트리로 각 조건을 실행하며, 모델과 추론 설정은 `CODEMIND_BENCH_MODEL`과 `CODEMIND_BENCH_EFFORT`로 바꿀 수 있다. Windows 동봉 CLI에서 셸 실행이 실패하면 [독립형 CLI 설정](docs/MCP_SETUP.md#독립형-codex-cli)을 참고한다.

파일 소유권을 기록하지 않는 드라이브에서 Git이 `dubious ownership`을 표시하면 대상 경로를 지정해 실행한다. 예를 들어 `git -c safe.directory=D:/CodeMind status`로 확인할 수 있다.

[아키텍처와 자체 점검](docs/ARCHITECTURE.md) · [확인된 한계](docs/KNOWN_LIMITATIONS.md) · [로드맵](docs/ROADMAP.md) · [AI 사용 및 의존성](docs/AI_USAGE.md)
