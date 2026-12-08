# CodeMind 로드맵

## 현재 단계

- TypeScript 심볼·참조·모듈 그래프와 코드 미리보기를 제공한다.
- 외부 수정·파일 이동·브랜치 변경을 감지하고 기준점에서 타입 진단과 승인된 테스트를 비교한다.
- 프로젝트 SQLite에 기억·작업·인수인계를 저장하고 Agent Hub에서 세 제품의 프로젝트 설정을 관리한다.
- 설정이 여러 개인 프로젝트, 프로젝트 참조, JavaScript 혼합 코드와 분석 인덱스 재사용을 제공한다. [언어 지원](LANGUAGE_SUPPORT.md)
- Architecture Guardian이 사용자 규칙을 실제 의존 관계와 대조하고, Change Guardian이 기준점 이후 새 위반을 보여 준다. [규칙 가이드](ARCHITECTURE_RULES.md)
- 0.5에서 Windows 설치와 워크스페이스 선택, 인덱스 상태, MCP 연결을 데스크톱에 묶었다. [0.5 검증](0.5_VALIDATION.md)
- 0.6에서 Change Contract를 추가했다. 승인한 작업 경계와 완료 조건을 실제 변경, 검증 근거, 사용자 판단과 연결한다. [0.6 검증](0.6_VALIDATION.md)
- 0.7 Arena에서 동일 스냅샷 독립 검토, 공개 후 반론, 관측 근거 연결 및 사용자 결정을 제공한다. [0.7 검증](0.7_VALIDATION.md)
- 0.8 통합 검증에서 필수 테스트 미실행, 직접 근거 부족, 분석 한계와 사용자 판단을 현재 계약에 연결한다. 독립 AI 검토는 선택할 수 있다. [0.8 검증](0.8_VALIDATION.md)
- 0.9 릴리스 후보는 Define / Develop / Verify, 안내형 Inventory 데모, 통합 검증의 우선 항목을 제공한다. 실제 Windows 배포와 보존 시험은 검증 보고서에서 확인할 수 있다. [0.9 검증](0.9_VALIDATION.md)
- 0.9.1의 선택 기능 Mindy는 중요한 프로젝트 상태를 데스크톱에 표시하고 관련 검증 화면을 연다. PNG와 상태별 포즈 시트로 외형을 교체할 수 있다. [Mindy 사용법](DESKTOP_COMPANION.md)
- 1.0은 기존 기능의 안정화, Windows 배포 검증 및 GenHacks 제출 준비에 집중했다. [1.0 검증](1.0_VALIDATION.md) · [출시 체크리스트](RELEASE_CHECKLIST.md)
- 1.0.2는 간편·전문가 모드, 실제 프로젝트 기반 계약 초안, 두 언어의 검증 설명과 코드 비교 개선을 제공한다. [검증 기록](1.0.2_VALIDATION.md)

## 다음 개발 단계

1. 실제 신규 개발자의 첫 사용, Windows 10, 다중 모니터, 서명 및 교차 공급자 Arena 검증을 추적한다.
2. 기존 Arena와 검증 근거를 활용해 구현 전 제안을 비교하는 최소 기능을 검토한다. 대규모 저장소 성능과 프로젝트 컴파일러 진단 호환성도 계속 추적한다. [1.1 해결책 비교 설계](ARENA_SOLUTION_COMPARISON_DESIGN.md)
3. Orca 연동, Java·C#·Python 분석, Mindy 추가 커스터마이징 및 기타 플랫폼은 향후 후보로 둔다. [기존 벤치마크](BENCHMARK.md)
