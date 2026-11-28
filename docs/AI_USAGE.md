# AI 개발 도구와 라이선스

## 사용한 개발 도구

- OpenAI Codex를 구현, 문서 작성, 테스트 및 결과 해석에 사용했다.
- 별도 독립형 Codex CLI 0.172.0 세션에서 `gpt-6.2-sol`과 `medium`으로 CodeMind MCP를 실제 호출했다. 기존 코드에서의 자체 분석과 새 코드에서의 도구 확인을 각각 기록했다. 저장소 전용 실행으로 Overview와 타입 검사도 다시 호출했다.
- 설치된 Codebase Memory MCP로 초기 모듈 관계를 조사했다. 인덱싱에서 빠진 테스트는 소스를 읽어 대조했다.
- 분석 정확도 수치는 합성 프로젝트와 정답 데이터, TypeScript 및 Node 실행 결과에서 계산했다. 모델의 설명이나 추정치를 측정값에 섞지 않았다.

## 직접 의존성

| 패키지 | 버전 | 용도 | 라이선스 |
| --- | --- | --- | --- |
| `typescript` | 6.0.3 | 컴파일러, Language Service, 빌드 | Apache-2.0 |
| `@modelcontextprotocol/server` | 2.4.0 | STDIO 서버 | Apache-2.0 |
| `@modelcontextprotocol/client` | 2.4.0 | 실제 프로토콜 통합 테스트 | Apache-2.0 |
| `zod` | 4.6.7 | 도구 및 API 스키마 | MIT |
| `@types/node` | 24.19.4 | Node 타입 정보 | MIT |
| `playwright-core` | 1.65.1 | 헤드리스 UI 검증 | Apache-2.0 |

버전은 설치된 패키지와 `package-lock.json`에서 확인했다. 라이선스 표는 각 패키지의 메타데이터를 기준으로 한다. [TypeScript](https://github.com/microsoft/TypeScript) · [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) · [Zod](https://github.com/colinhacks/zod) · [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) · [Playwright](https://github.com/microsoft/playwright)
