# CodeMind 0.4 성능 및 검증

0.4.1은 이 버전의 `c1d57bb`를 별도 작업 트리에서 다시 실행했다. 1,024파일 동일 사본의 반복 MCP 조회, 입력 검증 단계별 시간, 공개 프로젝트 결과는 별도 보고서에 있다. 이 문서 아래에는 기존 0.4 관측값을 보존한다. [0.4.1 검증 결과](0.4.1_VALIDATION.md)

2026년 11월 29일(KST), Windows 11의 D 드라이브에서 Node.js 24.21.0과 TypeScript 6.0.3을 사용했다. 비교 기준은 CodeMind 0.3의 커밋 `5c974770fc510d6726fc2e114925e3a47a9cc1ae`다. 0.3 원본에서도 타입 검사와 빌드, 자동화 16개 및 헤드리스 UI 1개가 통과했다.

## 확인한 0.3 기능

| 기능 | 회귀 검증 |
| --- | --- |
| Code Map · Impact Analysis · Live Tracking | 실제 심볼과 모듈 간선, 직접·간접 조회, 외부 편집·이동·브랜치 변화를 확인했다. |
| Change Guardian | 이전 진단·신규 오류, 승인 테스트 실제 실패, 결과의 최신성을 확인했다. |
| Project Memory · Agent Task Session · Smart Handoff · Conflict Detector | SQLite 복원과 동시 쓰기, 실제 Git 미병합과 작업 중첩, 독립 MCP 클라이언트의 인수인계 수락을 확인했다. |
| Context Optimizer · Multi-Agent Bridge | 응답 크기, 기록 출처, 파일과 심볼 범위, 세 제품의 설정 형식 및 실제 Codex 도구 호출을 확인했다. 여러 공급자 모델의 작업 재개는 별도 검증이 필요하다. |

0.4 UI 회귀 중 설정 등록 직후 분석 상태가 갱신 대기일 때 화면 재조회가 누락됐다. 사용자가 요청한 갱신은 대기 상태에서도 전달하도록 수정하고 실제 등록 완료 표시를 다시 확인했다.

Windows의 테스트 임시 폴더는 SQLite와 MCP 연결을 닫은 후 정리한다. D 드라이브의 파일 메타데이터 조회에서 한 차례 관측한 `UNKNOWN` 오류는 다시 읽으며, 재시도에서도 실패하면 분석 오류를 표시한다.

## 인덱싱과 검색

각 행은 같은 코드 사본을 대상으로 한 단일 실행이다. 0.4의 재시작은 새 Node 프로세스에서 측정했으며, 최초 분석과 재시작에서 얻은 그래프 해시를 대조했다. RSS는 분석 직후 프로세스 샘플이다. CodeMind 자체 비교에는 동일한 0.3 소스와 설치된 의존성 사본을 사용했다. 공개 프로젝트는 원래 설정에서 선택한 소스 20개를 분석했다. [ts-pattern v5.9.2, MIT](https://github.com/gvergnaud/ts-pattern/tree/f11be73acb18e1d653d4f252e7d75981d873a2e6)

| 프로젝트 | 파일 · 심볼 · 관계 | 0.3 첫 분석 | 0.4 첫 분석 | 0.4 재시작 | RSS 첫 분석 → 재시작 | 저장 인덱스 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 소형 시험 프로젝트 | 2 · 3 · 5 | 511 ms | 365 ms | 65 ms | 121 → 117 MiB | 5,299 B |
| 생성 모노레포 | 1,024 · 6,144 · 10,235 | Project References 미지원 | 3,538 ms | 2,568 ms | 316 → 180 MiB | 5,160,240 B |
| CodeMind 0.3 소스 사본 | 16 · 1,224 · 4,525 | 9,483 ms | 5,324 ms | 615 ms | 406 → 142 MiB | 1,624,630 B |
| 공개 ts-pattern | 20 · 422 · 1,490 | 2,577 ms | 2,829 ms | 377 ms | 216 → 124 MiB | 523,703 B |

생성 모노레포는 하위 패키지 8개와 루트, 구성 9개로 이뤄졌다. 컴파일러 진단 오류는 0개였다. 헤드리스 브라우저는 처음 노드 13개를 표시했고, 검색으로 마지막 패키지 파일을 찾아 노드 1개와 실제 소스 미리보기를 확인했다. 분석 지연은 저장 장치와 실행 시점의 부하에 따라 달라진다.

현재 CodeMind 0.4 자체 프로젝트도 별도로 분석했다. 소스 27개, 심볼 1,850개, 관계 6,939개와 타입 오류 0개를 확인했다.

공개 ts-pattern의 원래 설정을 사용한 사전 진단은 TypeScript 6의 명시적 `rootDir` 요구로 `TS5011` 1건을 반환했다. 같은 사본의 `tsc --noEmit`은 종료 코드 0이었다. 공개 사본의 소스와 설정은 유지했다. [TypeScript 6.0의 rootDir 변경](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html#rootdir-now-defaults-to-)

| 데이터셋 | MCP 프로젝트 개요 | MCP 심볼 검색 | MCP 컨텍스트 |
| --- | --- | --- | --- |
| 소형 | 40 ms · 652 B | 38 ms · 431 B | 358 ms · 959 B |
| 모노레포 | 3,083 ms · 3,522 B | 3,621 ms · 2,654 B | 3,500 ms · 8,483 B |
| CodeMind 사본 | 640 ms · 4,615 B | 569 ms · 2,596 B | 미측정 |
| 공개 ts-pattern | 173 ms · 4,036 B | 172 ms · 62 B | 미측정 |

MCP 왕복은 실제 별도 STDIO 프로세스에서 실행했다. 바이트는 구조화된 JSON 크기다. 저장된 인덱스는 검색과 그래프를 복원하지만 각 조회에서 현재 입력 확인이 여전히 필요하다. 이 비용은 모노레포에서 수 초 남아 있다.

## 갱신 정확도와 영향 분석

새 프로세스와 동시 작성 프로세스가 같은 프로젝트 인덱스를 열었다. 설치된 타입 선언 변경과 저장 파일 손상은 최신 상태로 사용하기 전에 감지해 다시 분석했다. 함수 본문, 이름, 매개변수, 반환 타입, 인터페이스, 파일 추가·이동·삭제, 간선 추가·제거, 설정, 브랜치 변경과 구문 오류의 그래프를 독립적인 전체 분석과 대조했다.

저장 인덱스로 재시작한 뒤 첫 함수 본문 편집에서 소형 277 ms, 모노레포 4,811 ms를 관측했다. 두 경우 관계를 다시 추출한 파일은 1개였다. 타입 서비스가 필요해 처음 생성하는 시간이 포함됐다. 0.3 소형의 즉시 편집은 이미 프로그램을 초기화한 상태에서 27 ms였다.

모노레포의 컴파일러를 열어 둔 상태에서 같은 변경을 별도로 비교했다. 증분 1,964 ms와 전체 3,143 ms의 그래프 해시가 일치했다. 다시 추출한 파일은 각각 1개와 1,024개였다. 두 실행 모두 인덱스 저장을 끈 상태다.

| 기존 정답 세트 | 재현율 | 정밀도 | 누락 | 추가 후보 |
| --- | --- | --- | ---: | ---: |
| 0.2의 8개 과제를 0.4로 재실행 | 14/15 (93.3%) | 14/19 (73.7%) | 1 | 5 |
| 0.3의 72파일 과제를 0.4로 재실행 | 19/19 (100%) | 19/51 (37.3%) | 0 | 32 |

앞선 정답 세트와 수치가 같았다. 누락 1건은 수정 뒤 처음 생긴 의존성이다. 관계 추적은 수정 전 경로와 수정 후 새 간선을 별도로 보여 준다. 이전 단위를 남겨 둔 의도적 누락은 타입 오류 없이 기존 테스트가 종료 코드 1로 검출했다. 72파일 기준 테스트는 통과했고 타입 오류는 0개였다.

Context Optimizer는 72파일의 세 요청에서 필요한 파일 19개를 모두 담았다. 8,500 B 예산에서 각각 8,215 B, 7,850 B, 7,527 B였고 내부 조회 시간은 603 ms, 534 ms, 455 ms였다. 이 크기에는 모델 토큰 추정치를 넣지 않았다.

## Architecture Guardian

실제 소스로 만든 세 계층에서 UI→Service와 Service→Data 참조를 허용했다. UI→Data 직접 참조, 새 순환, 보호 파일 변경의 정답 3개를 모두 검출했고 예외 파일의 참조는 허용했다. 직접 참조의 실제 줄·열과 대상, 위반 해결, 유효하지 않은 설정, Change Guardian의 새 위반 표시를 테스트했다.

별도 실제 Codex가 `get_architecture_rules`와 `check_architecture_violations`를 호출했다. 로컬 호출 시간은 각각 65 ms와 352 ms였다. Claude Code 2.1.332는 프로젝트 설정 승인 대기와 로그아웃으로 확인됐다. Antigravity CLI 1.5.19는 이번에도 제공자 할당량 오류 429로 종료됐고 CodeMind 호출을 남기지 않았다. 실제 서로 다른 공급자 모델 간 인수인계 성능은 미측정이다.

## 안정성 검증

로컬 HTTP 출처 검사, 역할별 MCP 도구, 승인 테스트, 손상 인덱스 복구, 동시 스토어 작성, 프로젝트 경계와 NTFS 외부 접합점 배제를 확인했다. 알려진 자격증명 형식은 코드 발췌, 타입 진단과 테스트 출력의 노출을 제한한다. 로컬 상태와 벤치마크 원본은 공개 저장소에 포함하지 않는다.

## 모델 비교

72파일 과제 `retry-delay`에서 시작 Git 트리 `5ccadee792b7634aaeabecf51a3c5a98ad724707`, 독립형 Codex CLI 0.172.0, `gpt-6.2-sol`, 추론 강도 `medium`을 고정했다. 기본 조건과 분석 연동 조건을 별도 사본에서 각각 한 번 실행했다. 분석 연결에서는 수정 전 영향 조회와 수정 후 진단을 안내했다.

| 조건 | 소비자 계약 | 보호 경로 수정 | 타입 오류 | 기본 테스트 | 탐색 명령 | 소요 | 입력 토큰 | 캐시 입력 | 출력 토큰 | 성공 MCP |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 기본 Codex | 8/8 | 0 | 0 | 통과 | 8 | 93.222초 | 256,479 | 219,520 | 1,788 | 0 |
| CodeMind 분석 | 8/8 | 0 | 0 | 통과 | 5 | 74.921초 | 280,374 | 240,000 | 1,642 | 3 |

연동 세션에서 `analyze_change_impact`, `get_index_status`, `validate_changes`를 실제 호출했다. 수정 누락은 두 조건에서 각각 0개였다. 한 쌍에서 걸린 시간과 탐색 명령은 줄었고 입력 토큰은 늘었다. 입력 수에는 캐시가 포함된다. 이 한 쌍에서 일반적인 시간이나 비용 개선을 확정할 수 없다. CodeMind의 컨텍스트 사용 조건을 포함한 앞선 비교는 [0.3 검증 결과](0.3_VALIDATION.md)에 있다.

## 재현

0.3과 공개 프로젝트까지 비교하려면 먼저 별도 사본을 준비한다. 아래 명령은 CodeMind 루트의 PowerShell에서 시작한다.

```powershell
New-Item -ItemType Directory -Force .local/stage4 | Out-Null
git -c safe.directory=D:/CodeMind worktree add --detach .local/stage4/baseline 5c974770fc510d6726fc2e114925e3a47a9cc1ae
git clone --depth 1 --branch v5.9.2 https://github.com/gvergnaud/ts-pattern.git .local/stage4/ts-pattern
```

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:ui
npm.cmd run bench:analysis
npm.cmd run bench:context
npm.cmd run bench:performance -- 'D:/CodeMind/.local/stage4/baseline' 'D:/CodeMind/.local/stage4/ts-pattern'
$env:CODEMIND_BENCH_SUITE = 'context'
$env:CODEMIND_BENCH_METHOD = 'analysis'
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

성능 명령의 첫 경로는 0.3 기준 사본, 둘째 경로는 공개 프로젝트의 별도 사본이다. 두 경로는 선택 사항이다. 원본 사본과 실험의 모든 출력은 로컬에 둔다. [0.4 계획과 채점 기준](0.4_PLAN.md) · [과거 결과](BENCHMARK.md)

생성된 모노레포의 증분·전체 결과를 직접 대조하려면 출력된 `performance-*` 경로를 지정한다.

```powershell
node bench/performance.mjs --compare-edit '.codemind-bench/performance-xxxx/monorepo' 'packages/unit-0/src/p000.ts'
```
