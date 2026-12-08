# 언어 설정과 번역 점검

새 Windows 프로필은 운영체제의 기본 표시 언어를 참고합니다. 한국어 환경에서는 한국어, 다른 환경에서는 영어로 시작합니다. 이미 저장된 언어가 있으면 그대로 읽습니다. 설정에서 언어, 테마, 워크스페이스 모드를 각각 바꿀 수 있습니다. 같은 프로젝트를 연 상태에서는 작업 화면과 편집 중인 초안을 이어서 볼 수 있습니다.

데스크톱 셸은 [문자열 사전](../desktop/strings.js), Mindy는 [상태 사전](../desktop/companion/labels.js), 워크스페이스는 [공통 사전](../web/i18n.js)과 각 화면의 번역 쌍을 사용합니다. 설치 화면에는 기존 NSIS 한국어 번역이 포함되며, 실행 파일 사용 중 제거가 멈추는 안내도 한국어로 제공됩니다.

| English | 한국어 |
| --- | --- |
| Change Contract | 변경 계약 |
| Allowed changes | 수정 허용 범위 |
| Protected files | 보호 대상 파일 |
| Architecture Guardian | 코드 구조 검사 |
| Change Guardian | 변경 사항 검사 |
| Blind Spot Detector | 검증 누락 탐지 |
| Unified Verification | 통합 검증 |
| Arena | AI 교차 검토 |
| Impact Analysis | 변경 영향 분석 |
| Evidence | 검증 근거 |
| Stale | 재검증 필요 |
| Unverified | 미검증 |
| Accepted exception | 예외 수용 |
| Handoff Center | 작업 인수인계 |
| Baseline | 변경 전 기준점 |
| Fingerprint | 소스 상태 식별값 |

코드, 파일 경로, 프로젝트에 저장된 요청, 사용자 작성 조건, 저장된 데모 예제, 실행 명령과 엔진·공급자의 원문 진단은 원래 형태로 표시됩니다. 제품과 도구 이름 등 화면에 쓰이는 식별자는 [허용 목록](../test/localization-allowlist.json)에 있습니다. 새 프로그램 문자열은 셸 또는 워크스페이스에서 번역 쌍을 추가하세요. 자동화는 사전 조회 키와 정적 HTML 키를 검사합니다. 화면 전환, 다국어 폼, 검증 상태, 실제 배치는 별도의 데스크톱 시험으로 확인합니다. 앱에서 제공하는 언어는 영어와 한국어입니다.
