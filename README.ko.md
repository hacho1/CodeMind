# CodeMind

**AI writes. AI reviews. Evidence decides. You approve.** · [English](README.md)

CodeMind는 AI가 수정할 범위를 정하고, 실제 코드 변경을 근거와 함께 검증하는 Windows 데스크톱 도구입니다. 작업과 맥락을 다음 개발 세션에 넘길 수 있습니다. TypeScript를 지원하며 호환되는 설정에서는 JavaScript를 실험적으로 지원합니다.

1. 준비된 `CodeMind-0.9.1-Setup-x64.exe`를 설치하고 **프로젝트 열기** 또는 **데모 체험**을 선택합니다. 분석과 MCP용 Node.js가 포함되어 있습니다.
2. **Define**에서 작업 목표와 허용 범위, 보호할 파일·심볼, 완료 조건을 정해 변경 계약을 승인합니다.
3. **Develop**에서 승인된 개발 지시를 복사합니다. 실제 변경 경로와 영향 후보를 확인하고 에이전트 연결이 필요하면 **에이전트 허브**에서 설정합니다.
4. **Verify**에서 필수 테스트 미실행과 확인된 실패를 먼저 확인합니다. 실행할 테스트를 검토하고 승인한 뒤 근거를 보고 최종 판단을 기록합니다.
5. Inventory 안내형 데모는 AI 계정 없이 이용할 수 있습니다. 독립 검토가 필요하면 **Arena**에서 공개된 의견을 통합 검증에 추가할 수 있습니다.

**설정 → 데스크톱 컴패니언 → Mindy 켜기**에서 검증 상태를 바탕화면에 표시할 수 있습니다. 투명 PNG 또는 상태별 PNG 포즈 시트로 외형을 바꿀 수 있습니다. [Mindy 사용법](docs/DESKTOP_COMPANION.md) · [0.9.1 검증](docs/0.9.1_VALIDATION.md)

[설치 및 체크섬](docs/INSTALLATION.md) · [빠른 시작](docs/QUICKSTART.md) · [MCP 설정](docs/MCP_SETUP.md) · [사용자 가이드](docs/USER_GUIDE.md)

![CodeMind 0.9의 한국어 라이트 테마에서 실행한 Inventory 안내형 데모](docs/images/codemind-0.9-guided-ko-light.png)

Windows 11에서 설치본을 실행했습니다. Windows 10은 별도 검증이 필요합니다. 연결한 에이전트는 MCP로 받은 데이터를 해당 제공업체에 전달할 수 있습니다. [변경 계약 가이드](docs/CHANGE_CONTRACT.md) · [0.6 검증](docs/0.6_VALIDATION.md) · [0.5 검증](docs/0.5_VALIDATION.md) · [기존 벤치마크](docs/BENCHMARK.md) · [확인된 한계](docs/KNOWN_LIMITATIONS.md)

프로젝트 자체의 별도 라이선스는 아직 지정되지 않았습니다. 번들 구성 요소의 라이선스는 고지에서 확인할 수 있습니다. [오픈소스 고지](THIRD_PARTY_NOTICES)

0.7의 세 과제에서 단일 검토는 기대 항목 4개를 모두 찾았고 Arena는 3개를 찾았습니다. 당시 놓친 필수 테스트 미실행 기록은 0.8에서 저장된 근거만으로 확인했습니다. [Blind Spot Detector 이용법](docs/BLIND_SPOT_DETECTOR.md) · [0.8 검증](docs/0.8_VALIDATION.md) · [0.7 검증](docs/0.7_VALIDATION.md)

[0.9 검증](docs/0.9_VALIDATION.md) · [안내형 데모](docs/DEMO_GUIDE.md) · [문제 해결](docs/TROUBLESHOOTING.md) · [출시 체크리스트](docs/RELEASE_CHECKLIST.md)
