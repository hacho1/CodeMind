# CodeMind 개발 지침

- 저장소 구조를 확인할 때는 설치된 Codebase Memory 스킬을 사용하고 커버리지가 빠진 경로는 소스로 대조한다.
- CodeMind MCP를 사용할 수 있으면 공용 심볼을 수정하기 전에 `search_symbols`, `analyze_change_impact` 및 필요한 방향의 의존 관계를 확인한다. 참조 위치의 실제 코드를 읽고 수정한 다음 `validate_changes`와 프로젝트 테스트를 실행한다.
- 외부 에이전트와 사용자 편집을 구분할 증거가 없으면 수정 주체를 알 수 없다고 표시한다. 간접 경로는 검토 후보로 다룬다.
- 대시보드에서 테스트를 추가할 때는 프로젝트 상대 경로와 실행 범위를 표시한다. 분석 MCP 도구에는 임의 셸과 테스트 실행을 추가하지 않는다.
- `npm run typecheck`, `npm test`, `npm run build`로 검증한다. 화면이나 브리지 변경은 빌드 후 `npm run test:ui`도 실행한다.
- 사용자 코드 변경을 자동으로 복구하지 않는다. `.codemind/`, `.codemind-bench/`, `.local/`은 로컬 산출물로 취급한다.
