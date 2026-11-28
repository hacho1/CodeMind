# CodeMind 아키텍처

## 데이터 흐름

```mermaid
flowchart LR
  P["TypeScript 프로젝트"] --> T["Compiler API / Language Service"]
  T --> G["심볼과 관계 그래프"]
  G --> W["Workspace 인덱스"]
  W --> M["STDIO MCP"]
  W --> U["분석 Worker와 로컬 대시보드"]
  W --> V["Change Guardian"]
  M --> S["로컬 MCP 활동 기록"]
  V --> R["로컬 기준점과 검증 결과"]
  S --> U
  R --> U
```

- `src/project.ts`가 TypeScript 설정과 버전별 소스 스냅샷을 관리한다. 내용에 변화가 없으면 기존 프로그램과 AST를 재사용하고, 파일 목록이나 해석 설정의 변화는 Language Service를 다시 초기화한다.
- `src/relations.ts`가 컴파일러로 해석된 선언, 호출, 참조, 상속, 구현, 모듈 관계를 기록한다. 호출 출발점은 해당 코드의 선언된 함수나 메서드이며, 파일과 열을 근거로 제공한다. 서로 연결되는 정적 모듈들의 집합을 순환으로 표시한다.
- `src/impact.ts`가 Language Service의 참조 검색으로 별칭을 따라간다. `src/queries.ts`는 조회 범위와 페이지 크기를 적용하고 정적 그래프 탐색 경로를 반환한다.
- `src/workspace.ts`는 감시 이벤트를 모아 처리한다. 파일 이벤트가 없는 경우에도 파일과 Git HEAD를 주기적으로 확인한다. 갱신 중이거나 설정을 읽지 못하면 이전 그래프와 현재 상태를 함께 표시한다.
- `src/guardian.ts`가 기준점의 파일 해시, 심볼, 관계, 진단을 현재 값과 비교한다. 타입 진단은 위치 줄이 바뀌어도 같은 파일·코드·내용의 개수를 대조한다. 승인된 테스트는 명령 셸을 거치지 않고 대상 프로젝트에서 Node 테스트 러너로 실행한다.
- `src/dashboard.ts`가 루프백 HTTP의 정적 화면과 API를 제공하고 `src/dashboard-worker.ts`에서 분석을 실행한다. 브라우저는 파일을 직접 열지 않고 API가 전달한 분석 결과와 지정된 소스 범위만 표시한다.
- `src/server.ts`가 각 MCP 도구의 입출력 계약과 실제 호출을 연결한다. 대시보드와 MCP는 같은 분석 모듈을 사용하고 로컬 상태 파일을 공유한다. 각 프로세스의 인덱스와 변경 기록은 독립적으로 갱신된다.

## 기존 구현 점검

| 중요도 | 발견한 문제 | 이어서 적용한 변경 |
| --- | --- | --- |
| Critical | 이번 소스 점검과 실행 검증에서 확인된 항목 0건 | 점검 범위는 로컬 경로·코드 미리보기·테스트 실행·MCP 입출력 |
| High | 기존 타입 검사에 수정 전 기준점과 관련 테스트 실행이 없어, 타입을 유지하는 동작 누락을 식별할 근거가 부족했다 | 기준점을 저장하고 진단·파일·심볼·관계·실제 테스트 결과를 비교한다 |
| High | 2차 구현 중 테스트 러너에서 파생한 검증 프로세스가 상위 Node 테스트 실행 계층을 상속해 0번 실행을 성공으로 처리하는 문제가 나왔다 | 테스트 러너의 내부 환경값을 제거하고, 실패하는 합성 테스트가 종료 코드 1을 반환하는지 검증했다 |
| Medium | 기존 MCP 요청은 Language Service를 매번 만들었고 실시간 변경 기록이 없었다 | 변경되지 않은 컴파일러 소스를 재사용하고 감시와 주기적 확인으로 갱신한다 |
| Medium | 기존 간접 결과는 파일 import 경로만 다뤘고 호출·상속·동적 관계를 표현하지 못했다 | 타입 기반 심볼 그래프와 불확실한 관계를 추가했다 |
| Low | 기존 저장소에는 UI와 배포용 빌드 진입점이 없었다 | TypeScript 컴파일 결과에서 대시보드와 MCP를 실행할 수 있게 했다 |

기존 축소 모델은 Codebase Memory로 모듈 관계를 확인했다. 빠른 인덱스에서 제외된 두 테스트 파일은 실제 소스로 대조했고, 기존 테스트 6개와 두 MCP 호출을 다시 실행했다. 자체 분석 결과는 [2차 실험과 자체 분석](BENCHMARK.md)에 있다.

## 저장과 접근

프로젝트 선택은 서버를 시작할 때 지정한다. HTTP는 루프백에만 열고, 변경 동작은 동일 출처의 JSON 요청을 받는다. 상태 파일은 대상 아래의 일반 디렉터리와 파일만 사용한다. 텍스트 미리보기는 인덱싱된 경로로 제한하고 화면에서 텍스트로 렌더링한다. 기준점에는 비교를 위한 프로젝트 소스가 로컬에 저장된다.

기술 선택은 TypeScript 6.0.3의 JavaScript Language Service와 로컬 STDIO MCP SDK 2.4.0을 유지했다. [TypeScript Language Service](https://github.com/microsoft/TypeScript/wiki/Using-the-Language-Service-API) · [MCP STDIO](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio) · [Node.js fs.watch](https://nodejs.org/docs/latest-v24.x/api/fs.html#fswatchfilename-options-listener)
