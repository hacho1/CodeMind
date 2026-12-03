# AI 개발 도구와 라이선스

## 사용한 개발 도구

- OpenAI Codex를 구현, 문서 작성, 테스트 및 결과 해석에 사용했다.
- 독립형 Codex CLI 0.172.0에서 `gpt-6.2-sol`과 `medium`으로 기존 자체 분석과 0.3의 세 과제를 비교했다. 별도 작업 사본에서 Codex가 직접 작업을 변경하고 MCP로 인수인계 기록을 남겼다.
- Claude Code 2.1.332와 Antigravity CLI 1.5.19의 Windows 실행 파일과 프로젝트 설정 경로를 확인했다. 제품 계정과 인증 상태는 각 CLI에 맡겼다. 실행에서 관측한 제한은 [0.3 검증 결과](0.3_VALIDATION.md)에 기록했다.
- 설치된 Codebase Memory MCP로 초기 모듈 관계를 조사했다. 인덱싱에서 빠진 테스트는 소스를 읽어 대조했다.
- 분석 정확도 수치는 합성 프로젝트와 정답 데이터, TypeScript 및 Node 실행 결과에서 계산했다. 모델의 설명이나 추정치를 측정값에 섞지 않았다.
- 0.4에서는 Codebase Memory 0.11.0의 그래프, 호출 추적, 커버리지로 0.3 분석 경로를 검토했다. 제외된 테스트는 직접 읽었다. 독립형 Codex CLI와 로컬 MCP를 연결해 72파일 사본의 비교 과제를 실행했다.
- 공개 측정 사본은 MIT 라이선스인 ts-pattern v5.9.2를 사용했다. 원본을 로컬 시험 경로에만 두고 CodeMind 공개 소스에는 포함하지 않았다. [ts-pattern 라이선스](https://github.com/gvergnaud/ts-pattern/blob/v5.9.2/LICENSE)
- 0.4.1에서 Codebase Memory로 호출 경로와 커버리지를 확인했다. 현재 소스와 테스트를 직접 대조했다. 독립 Codex 실행은 별도 합성 사본에서 CodeMind를 호출하고 코드를 수정했다. 종료 상태와 토큰은 CLI 이벤트에서, 기능 통과 여부는 각 작업 트리의 코드에 대해 별도 프로세스의 실행 결과에서 읽었다. [0.4.1 검증 결과](0.4.1_VALIDATION.md)
- 0.5 데스크톱 개발에는 Codex, Codebase Memory, Electron과 Playwright를 사용했다. 설치와 실행 결과는 Windows에서 실행한 패키지와 실제 시험 기록에 근거한다. 데모 인수인계에는 준비된 예제라는 출처를 표시한다. [0.5 검증 결과](0.5_VALIDATION.md)
- 0.6에서는 Codex와 Codebase Memory로 기존 Guardian, 저장소, 데스크톱 워커 및 MCP 경계를 확인했다. 통제된 위반은 시험 코드가 삽입했다. 별도 `gpt-6.2-sol` 세션의 작업은 로컬 MCP 호출 로그, 직접 확인한 소스 변경, 실제 승인 테스트 결과로 검증했다. [0.6 검증 결과](0.6_VALIDATION.md)
- 0.7에서는 Codex와 Codebase Memory로 검토 및 권한 흐름을 구현했고, Playwright 및 실제 STDIO 도구로 확인했다. 실제 모델 비교에는 고정된 합성 Inventory 과제와 독립 Codex 실행을 사용했다. 모델 제출, 준비된 데모 보고서와 독립 테스트 결과는 각각 출처를 기록했다. [0.7 검증 결과](0.7_VALIDATION.md)

## 0.8 개발과 재현

0.8 구현과 검증에는 Codex, Codebase Memory MCP, 실제 CodeMind STDIO 도구와 기존 테스트 도구를 사용했다. 0.7 시험의 SQLite와 비교 보고서를 읽어 원래 소스 지문을 다시 확인했다. 이 재분석에서 모델 호출은 0회였다. [0.8 검증](0.8_VALIDATION.md)

## 0.9 릴리스 후보

Codex로 안내형 작업 흐름, 데모와 통합 검증 개선을 구현했다. Codebase Memory로 기존 모듈과 호출 경로를 확인하고 Playwright로 격리된 Electron 앱을 실행했다. 안내형 데모는 샘플로 제공한 TypeScript와 승인된 Node 테스트를 사용한다. 모델이 코드를 작성한 것으로 표시하지 않는다. STDIO 응답과 실제 모델 도구 호출은 검증 보고서에서 각각 기록한다. [0.9 검증](0.9_VALIDATION.md)

## 0.9.1 Desktop Companion

Codex와 Codebase Memory로 상태 전달 경계를 확인하고 Playwright로 격리된 Electron 창을 실행해 연결을 확인했다. 기본 고양이 SVG는 이 저장소에서 제작했다. 사용자 PNG는 로컬에서 처리한다. 테스트 도구의 Arena 데이터는 자동화 시험에서 생성한 합성 제출이다.

## 1.0 안정화와 제출 준비

Codex로 Windows 회귀 하네스, 배포 의존성 업데이트, 검증 및 제출 문안을 준비했다. Codebase Memory로 Companion과 검증 경로를 확인하고 소스를 직접 읽었다. Playwright는 실제 Electron 화면과 관리 데모를 실행한다. 공식 대회 규정, 업스트림 릴리스 및 감사 권고를 확인했다. 시연 영상은 Windows System.Speech의 로컬 Microsoft Zira Desktop 내레이션과 FFmpeg로 편집했다. 1.0에서는 과거 실험을 다시 채점하거나 모델 성능 실험을 추가로 실행하지 않았다. [1.0 검증](1.0_VALIDATION.md)

## 직접 의존성

| 패키지 | 버전 | 용도 | 라이선스 |
| --- | --- | --- | --- |
| `typescript` | 6.0.3 | 컴파일러, Language Service, 빌드 | Apache-2.0 |
| `@modelcontextprotocol/server` | 2.4.0 | STDIO 서버 | Apache-2.0 |
| `@modelcontextprotocol/client` | 2.4.0 | 로컬 MCP 검사 및 통합 테스트 | Apache-2.0 |
| `zod` | 4.6.7 | 도구 및 API 스키마 | MIT |
| `smol-toml` | 1.9.1 | Codex 프로젝트 설정 파싱과 등록 검증 | BSD-3-Clause |
| `yaml` | 2.9.1 | pnpm 워크스페이스 YAML 파싱 | ISC |
| `@types/node` | 24.19.4 | Node 타입 정보 | MIT |
| `playwright-core` | 1.65.1 | 헤드리스 UI 검증 | Apache-2.0 |
| `electron` | 45.6.0 | 데스크톱 셸 | MIT |
| `electron-builder` | 26.18.0 | NSIS 설치 프로그램, ZIP | MIT |

버전은 설치된 패키지와 `package-lock.json`에서 확인했다. 라이선스 표는 각 패키지의 메타데이터를 기준으로 한다. [TypeScript](https://github.com/microsoft/TypeScript) · [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) · [Zod](https://github.com/colinhacks/zod) · [YAML](https://github.com/eemeli/yaml) · [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) · [Playwright](https://github.com/microsoft/playwright)
