# CodeMind

**Understand. Connect. Verify.**

CodeMind는 TypeScript의 심볼 참조와 import 관계를 분석해 Codex가 코드 변경 전에 영향을 받을 파일을 찾을 수 있게 한다. 첫 실험은 같은 수정 요청에서 CodeMind 연결이 연관 동작의 수정 누락을 줄이는지 측정한다.

[첫 파일럿 결과](docs/pilot.md)에서 두 조건 모두 연관 동작 검사 13개를 통과했다.

## 빠른 실행

Node.js 24 이상과 Git이 필요하다.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
```

## Codex 연결

Codex MCP 설정에 아래 서버를 추가하고 두 번째 경로를 분석할 프로젝트의 절대 경로로 지정한다. 대화에서 `analyze_change_impact`에 심볼 이름과 선언 파일을 넘긴 다음, 변경 후 `validate_changes`로 컴파일러 진단을 확인할 수 있다. [Codex MCP 설정](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

```toml
[mcp_servers.codemind]
command = "node"
args = ["D:/CodeMind/src/server.ts", "D:/CodeMind/bench/fixture"]
```

| 도구 | 반환값 |
| --- | --- |
| `analyze_change_impact` | TypeScript가 찾은 심볼 참조의 `파일:줄:열`과 간접 소비자가 거치는 정적 import 경로 |
| `validate_changes` | 현재 소스의 TypeScript 컴파일러 진단, 오류 수와 위치 |

서버는 시작할 때 지정한 프로젝트를 읽고 요청마다 현재 파일을 다시 분석한다. 지원 범위는 하나의 `tsconfig.json`으로 구성된 TypeScript 프로젝트다. 간접 경로에는 같은 모듈에서 다른 심볼을 사용하는 코드도 포함될 수 있다. 런타임의 동적 참조와 프로젝트 간 참조는 분석 범위 밖이다. 타입 검사와 별도로 벤치마크가 실제 동작을 채점한다.

## 비교 실험

독립형 Codex CLI에 로그인한 뒤 실행한다. Windows에서는 설치된 `codex.exe`의 절대 경로를 인자로 지정할 수 있다.

```powershell
npm.cmd run bench -- 'D:/tools/codex.exe'
npm.cmd run bench -- 'D:/tools/codex.exe' retry-delay
```

두 조건에 각각 동일한 Git 트리의 새 작업 폴더를 주고 같은 모델, 추론 설정, 요청, 테스트를 적용한다. 요청은 사용 가능한 경우 영향 분석 도구와 타입 검사 도구를 호출하도록 안내한다. 연결 조건에서만 CodeMind 서버를 등록한다. 기본 모델은 `gpt-6.2-sol`, 추론 설정은 `medium`이다. `CODEMIND_BENCH_MODEL`과 `CODEMIND_BENCH_EFFORT`로 바꿀 수 있다. [Codex 비대화형 실행과 JSONL 이벤트](https://learn.chatgpt.com/docs/non-interactive-mode)

채점기는 작업 폴더에 제공하지 않은 동작 검사로 핵심 변경, 연관 동작, 회귀 방지를 각각 확인한다. 연관 동작 검사가 실패할 때마다 누락 1건으로 센다. 여러 결과가 같은 수정으로 회복될 수 있으므로 이 수치는 파일 개수와 다를 수 있다. 핵심 변경의 통과 여부, 타입 검사, 기본 테스트, 실제 MCP 호출, 실행 시간도 기록한다. 원본 로그, 패치, 채점 JSON은 `.codemind-bench/`에 저장된다.

재현 시 Windows 데스크톱에 동봉된 CLI에서 셸을 열지 못하면 공개 패키지의 독립형 CLI를 프로젝트 안에 설치해 실행할 수 있다. [Codex CLI](https://learn.chatgpt.com/docs/cli/reference)

```powershell
New-Item -ItemType Directory -Force .local/codex | Out-Null
npm.cmd --prefix .local/codex install --no-save --no-package-lock @openai/codex@0.172.0
$cli = Get-ChildItem -LiteralPath .local/codex/node_modules/@openai -Recurse -Filter codex.exe |
  Select-Object -First 1 -ExpandProperty FullName
npm.cmd run bench -- $cli
```

파일 소유권을 기록하지 않는 드라이브에서 Git이 `dubious ownership`을 표시하면 대상 경로를 지정할 수 있다. 예를 들어 `git -c safe.directory=D:/CodeMind status`를 실행한다.

## 기술 선택

- TypeScript 6.0.3 Language Service의 `findReferences`로 심볼을 해석한다. TypeScript 7의 네이티브 전환과 분리해 기존 JavaScript 분석 API를 고정했다. [TypeScript Language Service](https://github.com/microsoft/TypeScript/wiki/Using-the-Language-Service-API) · [TypeScript 6 릴리스](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)
- Node.js와 MCP TypeScript SDK의 stdio 전송을 쓴다. Codex가 서버를 로컬 자식 프로세스로 시작하며, 두 도구는 소스나 설정을 바꾸지 않고 TypeScript를 검사한다. [MCP SDK stdio](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio)
- Serena도 의미 기반 참조 탐색을 제공하고, Codebase-Memory도 로컬 그래프와 변경 영향 분석을 제공한다. 이 프로젝트의 실험은 기본 Codex에 CodeMind를 연결했을 때 동작 누락이 달라지는지 측정한다. [Serena 도구](https://oraios.github.io/serena/01-about/035_tools.html) · [Codebase-Memory](https://github.com/DeusData/codebase-memory-mcp)
