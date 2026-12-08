<img src="docs/images/codemind-logo.png" alt="" width="64" height="64">

# CodeMind 1.0.2

**AI writes. AI reviews. Evidence decides. You approve.** · [English](README.md)

CodeMind는 AI가 수정할 범위를 먼저 승인하고, 실제 코드 변경과 테스트 근거를 확인해 사용자가 최종 판단하는 Windows 개발 도구입니다. 에이전트가 완료를 알린 뒤에도 필수 테스트가 남아 있다면 통합 검증에서 바로 확인할 수 있습니다.

![CodeMind 한국어 라이트 테마의 전문가 모드와 통합 검증](docs/images/codemind-1.0.2-verification-ko-light.png)

## Windows 배포본

CodeMind 1.0.2의 배포 대상은 Windows x64입니다. 공개 게시는 대기 중입니다. [릴리스 노트](docs/1.0.2_RELEASE_NOTES.md) · [배포 검증 및 SHA-256](docs/1.0.2_VALIDATION.md) · [설치 가이드](docs/INSTALLATION.md)

## Define · Develop · Verify

1. **작업 설정.** 새 작업에서 템플릿을 고른 뒤 실제 수정 파일, 보호 대상, 완료 조건을 확인하고 변경 계약을 승인합니다. [스마트 계약](docs/SMART_CONTRACT.md)
2. **AI 개발.** 승인된 지시로 작업하고 실제 변경과 영향 후보를 확인합니다. AI 연결 화면에서 로컬 MCP 점검과 에이전트 호출 기록을 살펴볼 수 있습니다. [MCP 설정](docs/MCP_SETUP.md)
3. **결과 검증.** 보호 위반과 미실행 테스트를 확인하고 변경 코드를 비교합니다. 이번 테스트 실행을 승인하고 현재 검증 근거를 살펴본 뒤 판단을 기록합니다. [변경 계약](docs/CHANGE_CONTRACT.md) · [통합 검증](docs/BLIND_SPOT_DETECTOR.md)

Code Map에서 TypeScript 파일·심볼 관계를 볼 수 있습니다. Arena의 독립 검토와 Mindy의 바탕화면 상태 표시는 선택 기능입니다. Mindy는 기본 비활성화 상태이며 PNG 또는 4 × 2 포즈 시트로 외형을 바꿀 수 있습니다. [Arena](docs/ARENA.md) · [Mindy](docs/DESKTOP_COMPANION.md)

## 검증 결과와 빠른 시작

간편 모드의 홈에서 작업 설정, AI 개발, 결과 검증을 이어갈 수 있습니다. 전문가 모드에서는 전체 분석과 협업 메뉴를 사용합니다. 앱을 재시작하지 않고 설정에서 한국어와 영어를 바꿀 수 있습니다. [사용자 모드](docs/USER_MODES.md) · [번역 범위](docs/LOCALIZATION.md) · [사용성 평가](docs/USABILITY_EVALUATION.md)

0.7의 합성 과제 세 개에서 단일 검토는 기대 항목 4개 중 4개, Arena는 3개를 찾았습니다. 당시 놓친 필수 테스트의 미실행 상태는 패킷에 이미 있었고, 0.8에서 저장된 근거만으로 이를 표시했습니다. [0.7 비교](docs/0.7_VALIDATION.md) · [0.8 검증](docs/0.8_VALIDATION.md)

검증 환경은 Windows 11 x64입니다. 분석과 MCP에 필요한 Node.js가 포함되어 있으며 Git 없이 데모를 실행할 수 있습니다. TypeScript를 주로 지원하며 JavaScript는 실험 지원입니다. **데모 체험 → 안내형 데모 시작**에서 가격 계산을 보호하고 준비된 편집을 적용한 뒤 실제 테스트를 실행해 보세요. [빠른 시작](docs/QUICKSTART.md) · [안내형 데모](docs/DEMO_GUIDE.md)

설치 파일은 미서명입니다. Windows 10과 실제 신규 사용자 평가는 추가 검증이 필요합니다. 외부 에이전트는 MCP로 받은 데이터를 공급업체에 전달할 수 있습니다. [알려진 한계](docs/KNOWN_LIMITATIONS.md) · [문제 해결](docs/TROUBLESHOOTING.md)

개발 및 검증에 OpenAI Codex, Codebase Memory, Playwright를 사용했습니다. 자체 라이선스 지정은 대기 중이며 번들 구성 요소의 라이선스는 별도 고지에 있습니다. [AI 사용 내역](docs/AI_USAGE.md) · [서드파티 고지](THIRD_PARTY_NOTICES)
