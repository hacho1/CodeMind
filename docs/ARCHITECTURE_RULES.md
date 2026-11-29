# Architecture Guardian 규칙

분석할 프로젝트의 루트에 `codemind.rules.json`을 둔다. [예제](../examples/codemind.rules.json)의 경로를 내 프로젝트에 맞춰 편집한다. [JSON Schema](../schemas/codemind.rules.schema.json)로 필드와 자료형을 확인할 수 있다. 실행할 때에는 ID 중복, 경로, 의존성 패턴 유무를 추가로 검사한다.

## 의존성 규칙

```json
{
  "version": 1,
  "rules": [
    {
      "id": "ui-through-service",
      "name": "UI에서 데이터 계층을 직접 참조하지 않음",
      "kind": "dependency",
      "from": ["src/ui/**"],
      "deny": ["src/data/**"],
      "severity": "error",
      "except": [
        { "from": "src/ui/legacy.ts", "to": "src/data/adapter.ts", "reason": "기존 어댑터의 이관 기간" }
      ]
    }
  ]
}
```

- `from`과 `to`는 프로젝트 상대 glob이다. 외부 패키지는 `package:@scope/name`처럼 지정한다.
- `allow`를 지정하면 그 범위를 벗어난 관계를 표시한다. `deny`는 같은 대상을 허용 목록에 넣어도 적용된다. `except`의 출발·도착 조건이 모두 맞으면 해당 간선을 예외로 처리한다.
- `relations`로 `import`, `re-export`, `dynamic-import` 중 검사할 간선을 고를 수 있다. 동적 import는 컴파일러가 실제 모듈을 결정한 경우에 검사한다.
- 테스트 전용 코드 참조와 공개 진입점 우회는 실제 내부 경로를 대상 패턴으로 지정한다. 예를 들어 패키지 사용자가 `packages/domain/src/internal/**`을 직접 참조하지 못하게 규칙을 만들 수 있다.

## 순환과 보호 경로

- `cycle`은 정적 import 및 re-export의 순환을 검출한다. 선택적인 `scope`와 `ignore`로 범위를 정한다.
- `protected`는 `paths`의 변경을 경고한다. 기준점에서 달라진 인덱스 파일과 Git이 관측한 변경을 비교한다. `ignore`로 예외를 적용할 수 있다.
- `severity`는 `error`, `warning`, `info`이며 생략 시 `warning`이다. `enabled: false`로 규칙을 비활성화한다. 규칙은 소스를 변경하거나 테스트를 실행하지 않는다.

## 확인 절차

`layers`에 이름과 경로를 지정하면 화면에 계층별 파일과 실제 연결 수가 표시된다. 경로가 여러 계층에 속하면 먼저 선언된 계층을 사용한다.

1. 변경 전에 Change Guardian에서 기준점을 저장하고 MCP `get_architecture_rules`로 수정 경로의 규칙을 확인한다.
2. 수정한 뒤 Architecture Guardian에서 실제 파일·줄·열과 도착 모듈을 열어 확인한다.
3. `check_architecture_violations`나 타입·관계 검증에서 새 위반과 해결된 위반을 확인한다. 규칙 파일을 바꾼 경우 두 코드 상태에 같은 현재 규칙을 적용했다는 표시가 나온다.

규칙을 설정하지 않은 프로젝트에는 설정 없음이 표시된다. 실패한 규칙 검증은 설정 오류로 표시된다. 외부 패키지의 이전 근거는 0.4에서 캡처한 기준점에 포함된다.
