export const templates = {
  ui: {
    title: ["UI improvement", "UI 개선"],
    scope: ["Select UI components, layout, or styles. Consider protecting data handling, sign-in, storage, payment, and business logic.",
      "화면 구성, UI 컴포넌트 또는 스타일을 선택하세요. 데이터 처리, 로그인, 저장, 결제와 비즈니스 로직은 보호 대상으로 검토하세요."],
    checks: [["diagnostics"], ["api"], ["manual", "Review the UI and confirm existing behavior", "화면과 기존 동작 확인"]],
  },
  bug: {
    title: ["Bug fix", "버그 수정"],
    scope: ["Select the files or symbols that reproduce the bug. Consider protecting public APIs, unrelated behavior, and existing tests.",
      "버그가 재현되는 파일이나 심볼을 선택하세요. 공개 API, 관련 없는 동작, 기존 테스트를 보호 대상으로 검토하세요."],
    checks: [["diagnostics"], ["manual", "Reproduce the bug before and after the fix", "수정 전후 오류 재현 확인"]],
  },
  feature: {
    title: ["New feature", "신규 기능"],
    scope: ["Choose the feature files and integration points. Consider protecting existing features, stored data and compatible APIs.",
      "신규 기능 파일과 연결 지점을 선택하세요. 기존 기능, 저장 데이터 형식, 호환성이 필요한 API를 보호 대상으로 검토하세요."],
    checks: [["diagnostics"], ["architecture"], ["manual", "Verify the new behavior and existing functionality", "새 동작과 기존 기능 확인"]],
  },
  refactor: {
    title: ["Refactoring", "리팩터링"],
    scope: ["Choose internal modules. Consider protecting public APIs, existing behavior, and data formats.",
      "내부 모듈을 선택하세요. 공개 API, 기존 동작, 데이터 형식을 보호 대상으로 검토하세요."],
    checks: [["api"], ["diagnostics"], ["manual", "Compare behavior before and after refactoring", "리팩터링 전후 동작 비교"]],
  },
  security: {
    title: ["Security review", "보안 검토"],
    scope: ["Start with a read-only scope. Record security findings with code locations and verifiable evidence. Approve a separate change contract before fixing them.",
      "읽기 전용으로 시작하세요. 코드 위치와 확인 가능한 근거를 남기고 수정할 때 별도 변경 계약을 승인하세요."],
    checks: [["manual", "Review findings, code locations, evidence and any separate fix scope", "발견 사항, 코드 위치, 근거와 별도 수정 범위 확인"]],
  },
};

const checks = {
  diagnostics: ["No new TypeScript errors", "새 TypeScript 오류 없음", { kind: "diagnostics", rule: "no-new" }],
  api: ["Public API remains compatible", "공개 API 호환성 유지", { kind: "api", rule: "public-api", symbols: [] }],
  architecture: ["No new architecture violations", "새 코드 구조 위반 없음", { kind: "architecture", rule: "no-new" }],
};

export function templateChecks(template, tr) {
  return templates[template].checks.map(([kind, en, ko]) => {
    const [english, korean, check] = checks[kind] ?? [en, ko, { kind: "manual" }];
    return { title: tr(english, korean), required: true, check: structuredClone(check) };
  });
}
