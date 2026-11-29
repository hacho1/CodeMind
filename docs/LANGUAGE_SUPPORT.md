# 언어 지원

| 순서 | 언어 | 0.4 범위 | 검토 사항 |
| --- | --- | --- | --- |
| 주력 | TypeScript | .ts, .tsx, .mts, .cts의 선언·참조·모듈 그래프, 영향 분석, 진단 | 여러 `tsconfig`, Project References, 모듈 해석 |
| 1 | JavaScript | `allowJs`, `checkJs`, `jsconfig`에서 포함한 .js, .jsx, .mjs, .cjs 실험 지원 | 기존 TypeScript 엔진을 공유한다. 정적 간선과 컴파일러가 해석한 심볼을 제공하며 진단은 `checkJs` 설정을 따른다. |
| 2 | Java | 미구현 | 마인크래프트 모드에 맞춰 JDK·Gradle 클래스패스, 생성 코드, 다중 source set을 다뤄야 한다. |
| 3 | C# | 미구현 | Unity·VRChat의 어셈블리 정의와 Roslyn 프로젝트 해석, 에디터 생성 참조를 검증해야 한다. |
| 4 | Python | 미구현 | 가상환경·패키지 경로·선택적 타입 정보와 동적 import의 경계를 정해야 한다. |
| 5 | Ren’Py | 미구현 | 스크립트의 label·jump·call 및 내장 Python을 함께 검증할 언어별 분석이 필요하다. |
| 후순위 | C/C++ | 미구현 | 컴파일 데이터베이스, 매크로, 조건부 빌드 구성과 헤더를 다뤄야 한다. |

JavaScript를 첫 확장으로 선택했다. 기존 분석기 안에서 TypeScript와 섞인 실제 모듈을 해석할 수 있어 별도 언어 서버와 빌드 도구가 필요한 Java·C#보다 추가 비용이 작다. Python도 별도 환경에서 모듈 해석과 타입 범위를 검증해야 한다. [TypeScript의 allowJs](https://www.typescriptlang.org/tsconfig/allowJs.html) · [TSConfig Project References](https://www.typescriptlang.org/docs/handbook/project-references.html)

## 분석 방식

| 방식 | 장점 | CodeMind에서 확인할 범위 |
| --- | --- | --- |
| 컴파일러 API | 실제 구성과 타입 정보를 이용해 파일 간 심볼을 해석한다 | 언어별 분석기 구현과 빌드 환경 지원이 필요하다. 0.4의 TypeScript·JavaScript에 사용한다. |
| LSP | 정의, 참조, 진단 등 공통 요청으로 언어별 서버에 연결한다 | 서버가 제공하는 기능과 작업공간 설정이 다르다. 전체 그래프 추출 및 영구 인덱스는 별도로 검증한다. |
| Tree-sitter | 빠른 구문 트리와 편집 중 파싱을 제공한다 | 이름 바인딩, 타입, 클래스패스 등 의미 해석이 별도로 필요하다. 구문만으로 확인한 관계는 추정 근거로 표시해야 한다. |

[Language Server Protocol 사양](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) · [Tree-sitter 문서](https://tree-sitter.github.io/tree-sitter/)

`src/analyzer.ts`는 프로젝트 발견, 파일 지원, 그래프·영향·진단, 기능 범위의 어댑터 계약을 정의한다. 현재 실행은 TypeScript 어댑터 하나를 연결한다. 새 언어의 빌드 함수를 자동 실행하거나 서로 다른 언어의 그래프를 병합하는 경로는 후속 검증이 필요하다.
