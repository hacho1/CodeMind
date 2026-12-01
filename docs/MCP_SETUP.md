# CodeMind MCP 설정

## 0.5 데스크톱에서 연결

1. 프로젝트를 분석한 뒤 **Agent Hub**에서 에이전트를 고릅니다. 설치 감지는 현재 컴퓨터에서 확인할 수 있는 실행 파일을 기준으로 표시합니다.
2. **Configuration and registration**에서 Essential, Collaboration 또는 Full 프로필을 선택합니다. 작업 기록을 수정할 에이전트에만 쓰기를 허용합니다.
3. **Preview registration**에서 프로젝트 경로, 설치된 런타임, 현재 분석 범위와 변경 파일을 확인합니다. **Apply reviewed change**로 승인합니다. 기존 파일은 로컬에 백업하며 다른 MCP 항목을 보존합니다. 자격증명이 들어 있는 것으로 감지한 파일은 에이전트 내에서 직접 편집해야 합니다.
4. **Verify local MCP**는 해당 설치의 Node와 서버를 시작하고 실제 STDIO에서 도구 목록 및 `get_index_status`를 호출합니다. 이 검사는 에이전트 로그인이나 모델을 사용하지 않습니다.
5. 에이전트에서 신뢰하는 프로젝트를 열고 프로젝트 서버를 승인하거나 재연결합니다. 모델의 실제 MCP 호출 여부는 에이전트 출력과 CodeMind의 해당 호출 기록을 함께 확인합니다.

설치본의 등록은 절대 경로를 사용합니다. 다른 프로젝트를 열거나 CodeMind를 닫아도 등록 대상은 유지됩니다. 앱이나 프로젝트를 이동했거나 분석 범위를 변경했다면 **Preview update**로 해당 항목만 갱신하고 새 세션을 시작하세요. [Codex CLI](https://developers.openai.com/codex/cli) · [Claude Code MCP](https://code.claude.com/docs/en/mcp) · [Antigravity MCP](https://antigravity.google/docs/mcp)

## 도구 프로필

기존 실행 인자는 Full 조회 전용으로 이어진다. 새 설정은 MCP 서버 명령의 프로젝트 경로 뒤에 플래그를 붙인다. Agent Hub에서 이 대시보드가 등록한 항목을 선택해 변경 내용을 미리본 후 적용할 수 있다. 수동 등록은 해당 프로젝트 설정의 `args`를 편집한다. 새 프로필을 사용하려면 MCP를 다시 연결하거나 새 에이전트 세션을 시작한다.

| 프로필 | 조회 범위 | 쓰기 설정 |
| --- | --- | --- |
| `--profile=essential` | 인덱스, 심볼, 영향 순위, 컨텍스트, 검증 근거 및 계약 조회 | 조회 전용 |
| `--profile=collaboration` | 작업, 기억, 규칙, 인수인계, Git 변경, 검증 리포트와 계약 범위 확인 | `--allow-writes`로 결정·작업·인수인계 및 계약 진술 기록 활성화 |
| `--profile=full` | 기존 도구 전체 | `--allow-writes`를 추가하면 기록 활성화 |

`get_index_status.freshness`는 `Fresh`, `Updating`, `Stale`, `Unavailable` 중 하나를 반환한다. `verifiedAt`은 현재 결과를 검증한 시각이다. 분석 설정을 복구한 뒤 조회를 다시 시도하면 새 분석이 실행된다.

`analyze_change_impact`의 `changeKind` 예시는 `signature`, `return-type`, `unit`, `behavior`다. `ranking.priority`는 우선 검토 목록이고 `ranking.candidates`는 전체 후보의 페이지다. 호출 위치와 반환값 소비, 타입 사용, 공유 진입점 등 관측 근거가 함께 제공된다.

`get_relevant_context.level`에는 `summary`, `evidence`, `source`를 지정할 수 있다. 요약은 파일·심볼·관계를, 근거는 위치·경로·서명·관련 규칙을, 코드는 범위 내 코드·테스트·Git 변경 발췌를 반환한다. Essential에서는 명시한 옵션이 없으면 요약을 반환한다. 그 외 설정은 이전 형식도 계속 사용할 수 있다. 후속 요청은 같은 입력을 사용해 수준만 높인다. 동일 패킷을 이미 받은 호출자는 `knownPacket`으로 동일 응답의 항목을 생략할 수 있다. 변경 후에는 새 패킷이 반환된다.

같은 제품의 독립 세션에 작업을 넘길 때 기록 권한을 켜고 `create_handoff`에 `sameAgent: true`를 보낸다. 수신자는 새 MCP 연결에서 `get_handoff_context`를 읽은 뒤 패킷 리비전으로 `accept_handoff`를 호출한다. Claude Code에서 로그인이 필요한 경우 사용자가 공식 CLI에서 로그인하고, 대상 프로젝트 서버를 승인한 뒤 `/mcp`를 확인한다. [Claude Code MCP 안내](https://code.claude.com/docs/en/mcp)

## 변경 계약 도구

| 도구 | 프로필 | 동작 |
| --- | --- | --- |
| `get_active_contract` | 전체 | 승인된 현재 작업의 목표, 허용 경계, 보호 대상 및 조건 ID를 조회한다. `taskId`로 연결 작업을 선택할 수 있다. |
| `get_contract_details` | 전체 | `id`와 현재 `revision`을 지정해 `summary`, `requirements`, `validation`, `evidence`를 읽는다. 근거 조회는 페이지를 지원한다. |
| `check_contract_scope` | Collaboration, Full | 승인 기준으로 후보 경로를 미리 대조한다. 심볼 단위 권한은 실제 변경 비교가 필요할 수 있다. |
| `record_contract_statement` | 쓰기를 허용한 Collaboration, Full | 미검증 주장, 계약 수정 제안이나 검증 요청을 기록한다. |

0.8 기본 조회 전용 도구는 Essential 16개, Collaboration 18개, Full 35개다. 쓰기를 허용하면 Collaboration 27개와 Full 44개가 노출된다. 에이전트는 현재 계약 번호와 `fresh` 값을 확인한다. 계약 승인, 테스트 실행 및 최종 수용은 Desktop에서 사용자가 수행한다. [계약 사용법](CHANGE_CONTRACT.md) · [근거 모델](EVIDENCE_MODEL.md)

## 통합 검증 조회

`get_verification_gaps`는 모든 프로필에서 현재 계약과 소스 지문, 필수 조건 집계, 분석 한계 및 후속 행동을 반환한다. 기본 `section`은 `summary`다. `id`를 생략하면 활성 계약을 찾는다. 상세 항목에는 `section: "gaps"`, 요구사항에는 `section: "coverage"`, 개별 사각지대의 관측 근거에는 `section: "detail"`과 `gapId`를 사용한다. 목록은 최대 8개 항목을 반환하고 `page.nextOffset`으로 이어간다.

Collaboration 또는 Full에서 초대받은 Arena를 조회하려면 같은 계약에 속한 `arena`의 `id`, `revision`, `token`을 보낸다. 초기 검토가 봉인된 동안 Finding의 내용과 개수는 응답에 나타나지 않는다. 요약은 모델 주장 없이 계산되고 테스트 실행이나 사용자 판단을 변경하는 도구가 없다. [통합 검증 사용법](BLIND_SPOT_DETECTOR.md)

## Arena 도구

| 도구 | 권한 | 용도 |
| --- | --- | --- |
| `get_review_packet` | Collaboration 또는 Full 읽기 | 초대받은 역할에서 Summary, Evidence 또는 허용된 Source의 페이지를 조회한다. |
| `get_arena_session` | Collaboration 또는 Full 읽기 | Overview와 공개된 Reports, Findings, Verification, Discussion을 읽는다. |
| `submit_review` | Collaboration 또는 Full 쓰기 | 역할 참여 또는 빌더·검토자의 최초 보고서를 기록한다. |
| `submit_review_response` | Collaboration 또는 Full 쓰기 | 공개 후 Finding ID에 연결된 반론과 근거 요청을 기록한다. |

모든 Arena 도구에는 `id`, 승인된 계약 `revision`, 역할별 `token`을 보낸다. 초대 지시문은 배정된 세션에만 붙여넣는다. 재접속에는 데스크톱에서 초대를 새로 발급한다. 사용자 승인 및 테스트 실행은 Desktop에서 이루어진다. 기존 에이전트가 Essential에 있으면 Agent Hub에서 Collaboration 또는 Full을 적용하고 새로 연결한다. [Arena 사용법](ARENA.md)

## Agent Hub에서 연결

대상 프로젝트를 열고 Agent Hub에서 설치 감지와 프로젝트 설정을 확인한다. 등록 미리보기에서 새 CodeMind 항목, 적용 대상, 백업 여부를 확인하고 적용한다. 같은 이름의 설정이 이미 있으면 복사 기능으로 필요한 값을 확인할 수 있다. 등록 해제는 이 화면에서 등록한 뒤 내용이 바뀌지 않은 CodeMind 항목에 적용된다. 다른 서버 항목은 보존되며, 자격증명이 있는 설정 파일은 화면에서 백업하거나 수정하지 않는다.

| 에이전트 | 프로젝트 설정 | 프로젝트에서 확인할 일 |
| --- | --- | --- |
| Codex | `.codex/config.toml` | 프로젝트 신뢰를 적용하고 새 세션에서 `get_workspace_status`를 호출한다. [공식 MCP 가이드](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) |
| Claude Code | `.mcp.json` | 로그인 후 프로젝트 서버를 승인하고 `/mcp`에서 확인한다. [공식 MCP 가이드](https://code.claude.com/docs/en/mcp) |
| Antigravity | `.agents/mcp_config.json` | 해당 프로젝트에서 세션을 열고 MCP 관리 화면에서 서버와 권한을 확인한다. [공식 MCP 가이드](https://antigravity.google/docs/mcp) |

CodeMind는 세 제품에서 제공하는 로컬 STDIO 형식을 사용한다. 제품의 사용자 범위 설정은 이 화면에서 변경하지 않는다. 설치 감지는 PATH 및 알려진 실행 파일 위치를 확인한다. 서버에 실제로 도달한 호출이 성공하면 마지막 성공 시간을 표시한다. 활성 연결 표시는 해당 프로세스의 성공한 호출을 근거로 한다. 공개 모델 에이전트로 확인한 범위는 [0.3 검증 결과](0.3_VALIDATION.md)에 있다.

프로필을 생략한 MCP 세션은 Full 조회 전용이다. 설정 미리보기에서 기록 권한을 선택할 수 있다. 표에 표시되는 제품은 클라이언트가 선언한 이름을 근거로 한다.

## Codex에서 연결

대상 프로젝트와 CodeMind 서버 경로를 각각 지정한다. 이미 진행 중인 세션은 도구 목록을 새로 읽는 세션에서 확인한다. CodeMind 저장소의 프로젝트 설정은 신뢰된 프로젝트에서 적용되며, 공용 설치에는 아래처럼 절대 경로를 사용한다. [Codex MCP 설정](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Codex 설정 우선순위](https://learn.chatgpt.com/docs/config-file/config-basic)

```toml
[mcp_servers.codemind]
command = "node"
args = ["D:/CodeMind/src/server.ts", "D:/CodeMind"]
startup_timeout_sec = 30
```

```powershell
codex mcp add codemind -- node 'D:/CodeMind/src/server.ts' 'D:/CodeMind'
codex mcp list
```

`codex mcp add`는 사용자 설정을 수정한다. 프로젝트 설정을 사용 중이면 Codex에 해당 저장소를 열고 신뢰한 후 새 세션을 시작하면 된다. Node가 Codex 환경의 PATH에서 감지되지 않으면 `command`에 Node 실행 파일의 절대 경로를 지정한다. `npm run build` 후 `dist/server.js`도 서버 진입점으로 사용할 수 있다.

## 저장소 전용 실행

이 저장소에만 CodeMind를 연결한 새 Codex 세션은 아래 명령으로 시작할 수 있다. 명시적 명령행 설정으로 서버를 등록하므로 사용자 전역 설정을 수정하지 않는다.

```powershell
npm.cmd run codex:self
```

명령 검색 경로에 독립형 `codex.exe`가 없거나 데스크톱 동봉 실행 파일이 선택되면 `CODEMIND_CODEX`에 독립형 실행 파일 경로를 지정한다. 이 실행 방법으로 별도 Codex 세션의 `get_project_overview`와 `validate_changes` 호출이 성공했다.

프로젝트 신뢰가 적용되지 않은 세션에서 `.codex/config.toml`만으로 실행했을 때는 도구가 등록되지 않았다. 현재 열린 대화의 도구 등록을 변경할 수 없는 경우 새 세션에서 저장소 전용 실행을 사용하거나, 연결 범위를 확인하고 Codex에서 프로젝트 신뢰를 설정한다.

## 도구

| 도구 | 주요 입력과 응답 |
| --- | --- |
| `get_project_overview` | 파일·심볼·관계 수와 외부 패키지, 모듈 순환 및 불확실한 관계 |
| `search_symbols` | `query`, `folder`, `kind`, `offset`, `limit`. 심볼 ID와 위치 |
| `get_symbol_details` | 파일·심볼 `id`, 선택적 `includeCode`와 `startLine`. 최대 24줄의 미리보기 |
| `get_dependencies` / `get_dependents` | 파일·심볼 `id`, `kind`, `depth` 1–5, 페이지 범위. 관계 근거와 경로. 파일의 기본 관계는 import와 re-export |
| `analyze_change_impact` | `symbol`, `file`, 선택적 `line`, `depth` 0–5, 페이지 범위. 직접 참조와 간접 모듈·심볼 경로 |
| `get_changed_files` | 페이지 범위. 현재 MCP 프로세스에서 관찰한 파일 및 브랜치 변화 |
| `validate_changes` | 현재 프로젝트의 TypeScript 진단과 오류 합계 |
| `get_index_status` | 인덱스 리비전, 최신성, 감시 상태 |
| `get_related_tests` | `files`. 분석 범위에 들어온 테스트와 관련 import 근거 |
| `get_validation_report` | 가장 최근에 저장된 Guardian 보고서의 제한된 요약 |

검색과 관계 목록은 응답당 최대 50개다. 모듈 경로에는 위치와 컴파일러 해석 근거가 포함된다. 루트 경로는 서버를 시작할 때 결정한다. MCP 요청에서 임의의 프로젝트를 추가하거나 테스트를 실행할 수 없다.

자체 분석은 `search_symbols`에서 `captureBaseline`을 찾고 반환된 ID로 `get_dependents`를 호출해 확인할 수 있다. 현재 열린 대화의 도구 목록과 별도 CLI 세션에서 관찰한 실제 MCP 호출을 구분한다. 브리지에서 선택된 로컬 프로젝트의 호출 기록을 확인할 수 있다.

### 0.3 조회 도구

| 도구 | 주요 입력과 응답 |
| --- | --- |
| `get_project_memory`, `search_project_memory` | `query`, `kind`, 페이지 범위. 기록, 작성자, 기준점, 첨부한 Guardian 근거와 최신성 |
| `get_project_rules` | 사용자가 작성한 규칙과 제약의 제한된 목록 |
| `get_active_tasks`, `get_task_context` | 작업 상태 필터 또는 `id`. 기록한 진행, 현재 검증과 작업 시작 이후 관측된 Git 변경 |
| `get_handoff_context` | 인수인계 `id`. 완료·남은 단계, Git과 소스 기준점, 관련 코드, 규칙, 마지막 검증과 최신성 |
| `get_relevant_context` | `symbol`, `file`, `query` 또는 `taskId`. `depth` 0–4, `maxBytes` 1,024–24,000, `limit` 1–30. `includeCode`로 발췌 포함, 다음 페이지에는 `nextOffset`과 `expectedFingerprint` 사용 |
| `get_change_context` | 선택적 `taskId`. 관측한 Git 상태와 파일별 변경 요약 |
| `check_task_conflicts`, `get_workspace_status` | `taskId` 또는 파일·심볼, 혹은 인자 없음. 선언된 중첩, 실제 미병합 경로, 인덱스와 프로젝트 ID |

### 0.3 기록 도구

| 도구 | 범위 |
| --- | --- |
| `record_project_decision` | 에이전트가 보고한 결정을 추가한다. 사용자 규칙과 검증 결과는 대시보드에서 작성한다. |
| `start_task`, `record_task_progress`, `finish_task` | 새 작업, 단계 갱신, Guardian 근거 확인. 기존 레코드 수정에는 현재 `revision`이 필요하다. |
| `create_handoff`, `accept_handoff` | 작업과 인수인계 상태를 함께 갱신한다. 구조화된 패킷을 읽은 뒤 올바른 수신 이름과 `revision`으로 수락한다. |

권장 작업 흐름은 `get_workspace_status` → `start_task` → `get_relevant_context` → `record_task_progress`다. 인수인계가 필요하면 `create_handoff`의 ID를 다음 세션에 전달한다. 받은 에이전트는 `get_handoff_context`에서 현재 Git 기준점을 확인한 뒤 `accept_handoff`를 호출할 수 있다. 완료 전에 대시보드에서 Guardian 기준점과 승인된 테스트를 확인한다.

## 독립형 Codex CLI

동봉된 Windows 실행 파일에서 셸 시작 문제가 발생하면 저장소 밖의 전역 설정을 바꾸지 않고 독립형 CLI를 설치해 쓸 수 있다. [Codex CLI 옵션](https://learn.chatgpt.com/docs/cli/reference) · [비대화형 실행과 JSONL](https://learn.chatgpt.com/docs/non-interactive-mode)

```powershell
New-Item -ItemType Directory -Force .local/codex | Out-Null
npm.cmd --prefix .local/codex install --no-save --no-package-lock @openai/codex@0.172.0
$cli = Get-ChildItem -LiteralPath .local/codex/node_modules/@openai -Recurse -Filter codex.exe |
  Select-Object -First 1 -ExpandProperty FullName
& $cli login status
npm.cmd run bench -- $cli retry-delay
```

## 0.4 분석 및 Architecture Guardian 도구

| 도구 | 확인할 정보 |
| --- | --- |
| `get_project_structure`, `get_workspace_packages` | 구성, 분석 범위 밖 경로, 패키지 간 실제 간선과 대표 위치 |
| `get_analyzer_capabilities`, `get_index_status` | 언어 지원과 실제 파일 수, 인덱스 상태, 캐시, 갱신 시간 및 저장 크기 |
| `get_architecture_rules` | 전체 또는 `file`에 적용할 프로젝트 규칙과 레이어 |
| `check_architecture_violations` | 실제 위반 위치, 기준점에서 추가·해결된 항목, 현재 규칙의 검증 상태 |
| `get_change_risks`, `get_graph_changes` | 공개 선언, 관계, 순환, Guardian 근거 및 최근 감시 배치의 리비전 |
| `get_dependency_path` | 인덱스 파일 또는 심볼 ID `from`과 `to`, 선택적 `depth` 1–5 및 `kind`. 선택 범위의 최단 정적 경로 하나 |

`analyze_change_impact`의 직접 참조와 간접 모듈 경로는 기존 호출에 그대로 제공된다. 추가 `findings`에 컴파일러 오류, 직접 관계, 심볼 경로를 가진 간접 영향, 모듈 검토 후보, 해석 불가 항목이 있다. 현재 타입 오류가 필요하면 `includeDiagnostics: true`를 사용한다.

`get_relevant_context`는 기존 옵션 외에 `maxFiles`, `maxSymbols`, `relationKinds`, `includeTests`, `includeMemory`, `handoffId`를 받는다. 기본 코드 발췌는 선택적이며 `bytes`는 구조화된 JSON의 UTF-8 크기다. 항목이 예산을 넘겼으면 `nextOffset`과 이전 페이지의 `expectedFingerprint`로 계속한다. `excluded.limited`는 파일·심볼 제한으로 생략된 항목이며 대상 또는 제한을 조정하면 추가로 조회할 수 있다.

대규모 조회 도구에는 페이지 매개변수가 적용된다. 구조화된 응답이 512 KiB를 넘으면 경로나 페이지 크기를 좁힌다. 아키텍처 규칙과 코드 발췌는 명시된 분석 데이터다. [0.4 실측 MCP 결과](PERFORMANCE.md)
