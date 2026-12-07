<img src="docs/images/codemind-logo.png" alt="" width="64" height="64">

# CodeMind 1.0.1

**AI writes. AI reviews. Evidence decides. You approve.** · [English](README.md)

CodeMind는 AI가 수정할 범위를 먼저 승인하고, 실제 코드 변경과 테스트 근거를 확인해 사용자가 최종 판단하는 Windows 개발 도구입니다. 에이전트가 완료를 알린 뒤에도 필수 테스트가 남아 있다면 통합 검증에서 바로 확인할 수 있습니다.

![CodeMind 1.0.1 한국어 라이트 테마의 Inventory 안내형 데모](docs/images/codemind-1.0.1-guided-ko-light.png)

## Windows 배포본

Windows x64용 1.0.1 설치본과 포터블을 준비했습니다. 공개 게시는 대기 중입니다. [릴리스 노트 및 SHA-256](docs/1.0.1_RELEASE_NOTES.md) · [설치 가이드](docs/INSTALLATION.md)

## Define · Develop · Verify

1. **Define.** 작업 목표, 허용 범위, 보호할 파일·심볼, 완료 조건을 정하고 기준점이 담긴 변경 계약을 승인합니다.
2. **Develop.** 승인된 지시로 작업하고 실제 변경 경로와 영향 후보를 확인합니다. 필요하면 Agent Hub에서 MCP를 연결합니다. [MCP 설정](docs/MCP_SETUP.md)
3. **Verify.** 현재 변경을 계약 및 아키텍처 규칙과 대조합니다. 미실행 테스트, 실패, 오래된 근거를 살펴보고 실행할 테스트를 명시적으로 승인합니다. 근거를 확인한 뒤 판단을 기록합니다. [변경 계약](docs/CHANGE_CONTRACT.md) · [통합 검증](docs/BLIND_SPOT_DETECTOR.md)

Code Map에서 TypeScript 파일·심볼 관계를 볼 수 있습니다. Arena의 독립 검토와 Mindy의 바탕화면 상태 표시는 선택 기능입니다. Mindy는 기본 비활성화 상태이며 PNG 또는 4 × 2 포즈 시트로 외형을 바꿀 수 있습니다. [Arena](docs/ARENA.md) · [Mindy](docs/DESKTOP_COMPANION.md)

## 검증 결과와 빠른 시작

1.0.1은 전체 차단 항목을 요구사항 집계 위에 표시하고, 안내형 데모에 현재 계약 상태를 반영하며, 근거에서 실제 코드 변경을 엽니다. 가상 개발자 세 역할의 탐색 테스트를 바탕으로 수정했습니다. Windows 회귀 테스트, 업데이트 및 탐색 테스트 결과를 기록했습니다. [1.0.1 검증](docs/1.0.1_VALIDATION.md) · [사용성 평가](docs/USABILITY_EVALUATION.md)

0.7의 합성 과제 세 개에서 단일 검토는 기대 항목 4개 중 4개, Arena는 3개를 찾았습니다. 당시 놓친 필수 테스트의 미실행 상태는 패킷에 이미 있었고, 0.8에서 저장된 근거만으로 이를 표시했습니다. [0.7 비교](docs/0.7_VALIDATION.md) · [0.8 검증](docs/0.8_VALIDATION.md)

검증 환경은 Windows 11 x64입니다. 분석과 MCP에 필요한 Node.js가 포함되어 있으며 Git 없이 데모를 실행할 수 있습니다. TypeScript를 주로 지원하며 JavaScript는 실험 지원입니다. **데모 체험 → 안내형 데모 시작**에서 가격 계산을 보호하고 준비된 편집을 적용한 뒤 실제 테스트를 실행해 보세요. [빠른 시작](docs/QUICKSTART.md) · [안내형 데모](docs/DEMO_GUIDE.md)

설치 파일은 미서명입니다. Windows 10과 실제 신규 사용자 평가는 추가 검증이 필요합니다. 외부 에이전트는 MCP로 받은 데이터를 공급업체에 전달할 수 있습니다. [알려진 한계](docs/KNOWN_LIMITATIONS.md) · [문제 해결](docs/TROUBLESHOOTING.md)

개발 및 검증에 OpenAI Codex, Codebase Memory, Playwright를 사용했습니다. 자체 라이선스 지정은 대기 중이며 번들 구성 요소의 라이선스는 별도 고지에 있습니다. [AI 사용 내역](docs/AI_USAGE.md) · [서드파티 고지](THIRD_PARTY_NOTICES)
