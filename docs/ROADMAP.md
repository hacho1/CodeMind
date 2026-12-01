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

## 다음 개발 단계

1. 0.8 Blind Spot Detector에서 근거가 부족하거나 이전 소스에 묶인 조건을 보여 준다. Orca 연동은 0.8.1의 선택 항목이다. [Blind Spot Detector 설계](BLIND_SPOT_DESIGN.md)
2. 0.9에서 외부 사용자, Windows 10, 빌드·배포 안정성과 공급자별 연동을 검증한다. Desktop Pet은 0.9.1의 선택 항목이다.
3. 1.0을 GenHacks 출품용으로 준비한다. 대회 제출 전까지 TypeScript와 실험적인 JavaScript 지원에 집중한다. [기존 벤치마크](BENCHMARK.md)
