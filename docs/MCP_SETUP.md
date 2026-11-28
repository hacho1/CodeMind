# CodeMind MCP 설정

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
