# CodeMind

**AI writes. AI reviews. Evidence decides. You approve.** · [English](README.md)

CodeMind는 AI가 수정할 범위를 정하고, 실제 코드 변경을 근거와 함께 검증하는 Windows 데스크톱 도구입니다. 작업과 맥락을 다음 개발 세션에 넘길 수 있습니다. TypeScript를 지원하며 호환되는 설정에서는 JavaScript를 실험적으로 지원합니다.

1. 준비된 `CodeMind-0.8.0-Setup-x64.exe`를 실행하고 시작 메뉴에서 CodeMind를 엽니다. 분석과 MCP용 Node.js가 포함되어 있습니다.
2. **프로젝트 열기**에서 폴더를 선택하거나 **데모 체험**을 누릅니다. 폴더를 열면 감지된 설정과 제외 범위를 확인할 수 있습니다.
3. 코드 맵에서 파일과 심볼의 관계를 확인합니다. 변경 영향 분석은 실제 관계를 근거로 먼저 볼 후보를 보여줍니다.
4. **변경 계약**에서 허용 범위와 보호할 파일·심볼, 완료 조건을 설정합니다. 기준점을 승인한 뒤 수정 결과를 검증합니다. 테스트는 화면에 표시된 명령을 승인하면 실행합니다.
5. 에이전트 허브에서 MCP 등록을 미리 보고 적용합니다. **로컬 MCP 검사** 결과와 에이전트가 보고한 실제 도구 호출은 각각 표시됩니다.
6. **통합 검증**에서 필수 테스트 미실행, 오래된 근거, 수동 검토와 분석 범위 제한을 확인합니다. 에이전트 연결 없이 사용할 수 있습니다.
7. 독립 검토가 필요한 경우 **Arena**를 사용합니다. 공개된 의견과 실제 근거를 통합 검증에서 함께 확인할 수 있습니다.

[설치 및 체크섬](docs/INSTALLATION.md) · [빠른 시작](docs/QUICKSTART.md) · [MCP 설정](docs/MCP_SETUP.md) · [사용자 가이드](docs/USER_GUIDE.md)

![Windows에서 실행한 CodeMind 0.8 인벤토리 데모의 통합 검증 화면](docs/images/codemind-0.8-verification-ko.png)

Windows 11에서 설치본을 실행했습니다. Windows 10은 별도 검증이 필요합니다. 연결한 에이전트는 MCP로 받은 데이터를 해당 제공업체에 전달할 수 있습니다. [변경 계약 가이드](docs/CHANGE_CONTRACT.md) · [0.6 검증](docs/0.6_VALIDATION.md) · [0.5 검증](docs/0.5_VALIDATION.md) · [기존 벤치마크](docs/BENCHMARK.md) · [확인된 한계](docs/KNOWN_LIMITATIONS.md)

프로젝트 자체의 별도 라이선스는 아직 지정되지 않았습니다. 번들 구성 요소의 라이선스는 고지에서 확인할 수 있습니다. [오픈소스 고지](THIRD_PARTY_NOTICES)

0.7의 세 과제에서 단일 검토는 기대 항목 4개를 모두 찾았고 Arena는 3개를 찾았습니다. 당시 놓친 필수 테스트 미실행 기록은 0.8에서 저장된 근거만으로 확인했습니다. [Blind Spot Detector 이용법](docs/BLIND_SPOT_DETECTOR.md) · [0.8 검증](docs/0.8_VALIDATION.md) · [0.7 검증](docs/0.7_VALIDATION.md)
