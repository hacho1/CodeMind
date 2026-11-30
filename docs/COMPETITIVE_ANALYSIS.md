# 유사 개발 도구 비교

2026년 12월 1일 공식 저장소와 문서를 기준으로 확인했다. 아래의 미확인은 해당 범위의 근거를 찾지 못한 항목이다. 실행 성능의 비교는 수행 범위에 포함하지 않았다.

| 도구 | 지원 언어와 실행 | 코드 관계 및 영향 | 규칙과 변경 검증 | 에이전트와 사용 방식 |
| --- | --- | --- | --- | --- |
| CodeMind 0.4.1 | TypeScript 주력, JavaScript 실험 지원. 로컬 STDIO와 Windows 우선 대시보드 | 실제 설정을 읽는 TypeScript 컴파일러, 심볼·모듈 관계, 근거 기반 영향 순위 | 사용자가 선언한 계층·순환·보호 경로와 기준점 전후 상태, 승인한 테스트 | 도구 프로필, 프로젝트 SQLite 기억·작업·인수인계. 별도 Codex 세션의 변경까지 확인. Claude Code와 Antigravity 모델 수신은 차단 상태 |
| GitNexus | TypeScript·JavaScript, Java, C#과 다수 언어. 로컬 CLI 및 인덱스. 언어별 범위 상이 | 호출·실행 흐름·의존 관계, `impact`, Git diff의 `detect_changes` | Git 변경 영향 조회 지원. CodeMind와 같은 사용자 계층 정책·승인 테스트 비교는 미확인 | MCP와 편집기 설정, 로컬 공유 서버, 웹 UI. 구조화 작업 수락은 미확인. [공식 저장소](https://github.com/abhigyanpatwari/GitNexus) |
| CodeGraphContext | TypeScript·JavaScript, Python, Java, C# 등. 로컬 CLI와 여러 그래프 DB. 언어·인덱서별 범위 상이 | 호출·상속·콜 체인 조회, 감시 갱신. Git diff의 영향 지표는 미확인 | 사용자 규칙의 기준점 비교와 승인 테스트 연동은 미확인 | CLI 설정 마법사와 MCP. 프로젝트 작업 소유권과 인수인계 수락은 미확인. [공식 저장소](https://github.com/CodeGraphContext/CodeGraphContext) |
| dependency-cruiser | JavaScript·TypeScript와 프런트엔드 모듈 형식. 로컬 CLI | 모듈 그래프, import 탐색과 시각화 | 사용자 정의 의존 규칙, 순환·레이어 제약 검증, CI 실행. 심볼 단위 영향과 작업 기준점 상태는 미확인 | 설정 파일과 검증 CLI. 공유 작업·인수인계는 미확인. [공식 저장소](https://github.com/sverweij/dependency-cruiser) |
| Beads | 언어 독립 작업 데이터. 로컬 CLI와 Dolt 기반 저장 및 동기화 | 코드 심볼과 영향 분석은 미확인. 작업 차단 및 의존 상태를 관리 | 코드 규칙 검증과 테스트 근거 연동은 미확인 | 에이전트에 새 작업과 이어갈 상태를 제공하는 영속 작업 그래프. CLI에서 초기화하고 작업 상태를 읽고 갱신한다. [공식 저장소](https://github.com/gastownhall/beads) |

CodeMind에서는 사용자가 작성한 규칙을 작업 전에 함께 읽고, 해당 변경에서 새 위반과 해결된 위반을 확인한 뒤 검증 근거와 남은 요구사항을 다음 세션에 전달한다. 발표에서는 이 흐름을 Code Intelligence, Architecture Guardian, Shared Memory, Agent Handoff의 한 시나리오로 보여줄 수 있다. 여러 공급자 간 실제 인수인계와 모델의 수정 누락 감소는 추가 근거가 필요하다. [CodeMind 검증 결과](0.4.1_VALIDATION.md)
