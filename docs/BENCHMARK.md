# CodeMind 2차 검증과 비교 실험

0.7 Arena의 비교 과제는 공개 선언 변경, 타입 검사를 통과하는 가격 계산 오류, 서비스 경계 및 테스트 범위 누락으로 사전에 고정했다. 독립 검토 단일 응답과 Arena 제출을 같은 스냅샷 및 관측 근거에서 채점했다. 출력이 완료된 범위와 모델 사용량은 해당 보고서에 있다. [0.7 Arena 실험](0.7_VALIDATION.md)

0.4.1은 기존 8개 및 72파일 사례를 재실행하고, 별도 홀드아웃과 상위 후보 정밀도를 측정했다. 실제 Codex는 새 공개 API 계약 과제에서 일반 세션, 0.4 Full, 0.4.1 Essential을 각각 한 번 실행했다. 과제·조건·측정 지표는 이전 수치와 함께 해석할 때 구분한다. [0.4.1 벤치마크와 모델 실행](0.4.1_VALIDATION.md)

Windows에서 2026년 11월 28일(KST)에 실행했다. Node.js 24.21.0과 TypeScript 6.0.3을 사용했다.

## 정답이 있는 8개 시나리오

수정 전 CodeMind가 반환한 직접 참조 및 최대 3단계 간접 경로의 파일을 중복 제거했다. 이미 수정하기로 지정한 선언 파일은 예측에서 제외했다. 이후 고정된 변경을 적용해 필요한 하위 파일의 정답과 비교하고, TypeScript와 Node 테스트를 각각 실행했다.

| 과제 | 실제 수정 대상 | 발견 | 일치 | 누락 | 과대 후보 | 분석 ms | 수정 후 타입 오류 | 테스트 종료 코드 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rename-function` | 2 | 3 | 2 | 0 | 1 | 2232 | 0 | 0 |
| `change-parameter` | 2 | 3 | 2 | 0 | 1 | 1238 | 0 | 0 |
| `change-return-type` | 2 | 3 | 2 | 0 | 1 | 2265 | 0 | 0 |
| `change-class-interface` | 2 | 2 | 2 | 0 | 0 | 845 | 0 | 0 |
| `change-shared-structure` | 2 | 2 | 2 | 0 | 0 | 787 | 0 | 0 |
| `move-module` | 2 | 3 | 2 | 0 | 1 | 1335 | 0 | 0 |
| `add-dependency` | 1 | 0 | 0 | 1 | 0 | 1536 | 0 | 0 |
| `intentional-omission` | 2 | 3 | 2 | 0 | 1 | 501 | 0 | 1 |
| 총합 | 15 | 19 | 14 | 1 | 5 | | 0 | |

정답 파일 재현율은 93.3%이고, 추천 후보 중 실제 수정이 필요했던 비율은 73.7%다. 과대 후보에는 유효한 import 경로를 가진 소비자도 포함된다. 분석 시간은 최초 인덱스와 조회를 계산하는 데 걸린 시간이다.

- 함수 이름 변경 뒤에는 이전 선언 제거와 새 선언 추가를 확인했다. 모듈 이동 뒤에는 이동 및 새 import 경로를 확인했다.
- 누락 1건은 변경 후에 처음 추가된 호출 관계다. 변경 전 그래프에는 그 소비자가 없었고, 변경 뒤 새 간선을 확인했다.
- 의도적 누락에서 연관 소비자 중 하나를 이전 단위로 남기면 타입 오류는 0개지만 실제 Node 테스트는 종료 코드 1로 실패했다. 다른 일곱 과제의 테스트는 종료 코드 0이었다.

## CodeMind 자체 분석

기존 구현을 Codex에서 열고 `withProject`를 분석했을 때 `src/impact.ts`와 `src/project.ts`의 직접 참조, `src/server.ts`의 간접 경로를 반환했다. 기존 TypeScript 파일 3개를 검사했고 오류는 0개였다.

최종 구현의 자체 분석은 TypeScript 파일 10개, 심볼 708개, 관계 2,240개를 반환했다. 정적 모듈 순환은 0개, 참조 미발견 후보는 37개였다. 독립적인 TypeScript 빌드와 진단도 성공했다.

- [대시보드 런처](../src/dashboard.ts)는 분석 Worker를 시작한다. [대시보드 Worker](../src/dashboard-worker.ts#L84)의 `dispatch`가 [Guardian](../src/guardian.ts#L127)의 `captureBaseline`을 호출한다. Compiler API의 호출 간선을 실제 소스 위치와 대조했다. 브라우저 테스트는 버튼 입력이 해당 Worker와 Guardian까지 도달하는지도 확인했다.
- [MCP 진입점](../src/server.ts)은 같은 Workspace, 조회 로직 및 컴파일러 진단을 호출한다. 브라우저의 Agent Bridge에서 해당 Codex 클라이언트가 남긴 실제 기록을 확인했다.
- 자체 검토에서 반환 객체의 축약 속성을 통해 호출되는 `openProject.refresh`가 참조 미발견 후보로 표시됐다. 컴파일러로 축약 속성의 값 심볼을 확인하도록 바꾼 뒤 [`withProject`](../src/project.ts#L143) 및 [`Workspace.refresh`](../src/workspace.ts#L158)에서 오는 호출을 찾았다. 회귀 테스트는 같은 패턴을 별도 프로젝트에서 확인한다.

## 실제 Codex 연결과 A/B

별도 Codex CLI 0.172.0 세션에서 2차 MCP 도구 호출 10회가 성공했다. 필수 도구 8종을 모두 호출했고 인덱스 상태 호출도 확인했다. 이후 저장소 전용 실행으로 새 Codex 세션에서 Overview와 타입 검사를 다시 호출했다. 프로젝트 설정만 사용했을 때는 프로젝트 신뢰가 적용되지 않아 도구가 로드되지 않았으며, 명시적 실행은 성공했다. [연결 방법](MCP_SETUP.md)

2차 구현 중 기존 `retry-delay` 과제를 기본 Codex와 CodeMind 연결 조건에서 한 번씩 다시 실행했다. 동일한 시작 Git 트리, 요청, `gpt-6.2-sol` 모델과 `medium` 설정을 사용했다.

| 조건 | 연관 동작 통과 | 수정 누락 | 타입 오류 | 기본 테스트 종료 코드 | 실제 MCP 성공 호출 | 실행 시간 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 기본 Codex | 6/6 | 0 | 0 | 0 | 0 | 66.820초 |
| CodeMind 연결 | 6/6 | 0 | 0 | 0 | 3 | 72.225초 |

연결 조건에서 영향 분석, 인덱스 상태, 타입 검사를 호출했다. 이번 한 쌍에서는 수정 누락 감소가 관측되지 않았다. [이전 3개 과제 결과](pilot.md)

## 재현

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:ui
npm.cmd run bench:analysis
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

최종 TypeScript 검사와 빌드, 분석·MCP·감시·Guardian 테스트 11개, 실제 헤드리스 브라우저 테스트 1개가 통과했다. 분석 보고서, 개별 패치, Codex JSONL은 실행 시 로컬 `.codemind-bench/`에 생성된다.

## 후속 버전

0.8은 저장된 0.7 시험 세 건의 소스 지문과 보고서를 읽어 필수 테스트 미실행을 다시 확인했다. 기존 계약 보고서와 Arena 패킷은 미검증 상태를 가지고 있었다. Arena Finding에 없던 항목을 0.8이 전용 사각지대와 후속 행동으로 표시했다. 새 모델 요청은 0회였다. `node bench/verification-gaps.mjs <기존 보고서> <저장된 시험 폴더> <0.4.1 홀드아웃>`으로 재분석할 수 있다. 원래 시험의 채점 규칙과 수치는 [0.7 검증](0.7_VALIDATION.md)에, 이번 지표는 [0.8 검증](0.8_VALIDATION.md)에 기록한다.

0.3의 72파일 영향 분석과 Codex 비교 기록, 0.4의 같은 정답 기준 재실행 및 대규모 인덱스 측정 기록을 확인할 수 있다. [0.3 검증 결과](0.3_VALIDATION.md) · [0.4 성능·정확도 결과](PERFORMANCE.md)
