# CodeMind

**Understand. Connect. Verify.** · [English](README.md)

CodeMind는 코드 변경이 어디에 영향을 주는지 찾아보고, 프로젝트 규칙과 대조하고, 다음 개발 세션에 작업을 넘기는 Windows 데스크톱 도구입니다. TypeScript를 지원하며 JavaScript는 호환되는 설정이 있는 프로젝트에서 실험적으로 지원합니다.

1. 준비된 x64 설치 파일을 실행하고 시작 메뉴에서 CodeMind를 엽니다. 분석과 MCP용 Node.js가 포함되어 있습니다.
2. **프로젝트 열기**에서 폴더를 선택하거나 **데모 체험**을 누릅니다. 폴더를 열면 감지된 설정과 제외 범위를 확인할 수 있습니다.
3. 코드 맵에서 파일과 심볼의 관계를 확인합니다. 변경 영향 분석은 실제 관계를 근거로 먼저 볼 후보를 보여줍니다.
4. 변경 검증에서 기준점을 저장하고, 수정 후 프로젝트 규칙과 새 진단을 확인합니다. 테스트는 화면에 표시된 범위를 승인하면 실행합니다.
5. 에이전트 허브에서 MCP 등록을 미리 보고 적용합니다. **로컬 MCP 검사** 결과와 에이전트가 보고한 실제 도구 호출은 각각 표시됩니다.

[설치 및 체크섬](docs/INSTALLATION.md) · [빠른 시작](docs/QUICKSTART.md) · [MCP 설정](docs/MCP_SETUP.md) · [사용자 가이드](docs/USER_GUIDE.md)

![Windows에서 실행한 CodeMind 0.5 인벤토리 데모](docs/images/codemind-0.5.png)

Windows 11에서 설치본을 실행해 검증했습니다. Windows 10은 배포 대상이며 별도 환경의 실행 검증이 필요합니다. 연결한 에이전트는 MCP로 받은 데이터를 해당 제공업체에 전달할 수 있습니다. [0.5 검증](docs/0.5_VALIDATION.md) · [기존 벤치마크](docs/BENCHMARK.md) · [확인된 한계](docs/KNOWN_LIMITATIONS.md)

프로젝트 자체의 별도 라이선스는 아직 지정되지 않았습니다. 번들 구성 요소의 라이선스는 고지에서 확인할 수 있습니다. [오픈소스 고지](THIRD_PARTY_NOTICES)
