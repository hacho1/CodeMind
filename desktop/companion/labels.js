const messages = {
  idle: ["Idle", "대기", "No active task.", "현재 진행 중인 작업이 없어요."],
  task: ["Task registered", "작업 등록됨", "A development task is registered.", "등록된 개발 작업이 있어요."],
  activity: ["Recent activity", "최근 활동", "Recent activity was observed for the project.", "프로젝트에서 최근 활동을 확인했어요."],
  "review-waiting": ["Review pending", "검토 제출 대기", "Waiting for Arena submissions.", "Arena 검토 제출을 기다리고 있어요."],
  published: ["Review published", "검토 공개됨", "Arena review results are available.", "Arena 검토 결과가 공개됐어요."],
  verifying: ["Verifying", "검증 중", "CodeMind is running verification.", "CodeMind가 실제 검증을 실행 중이에요."],
  boundary: ["Contract violation", "계약 위반", "A change violated the contract boundaries.", "계약 범위 또는 보호 대상의 위반을 확인했어요."],
  failed: ["Required check failed", "필수 검증 실패", "A required check failed.", "필수 검증이 실패했어요."],
  architecture: ["Architecture violation", "아키텍처 위반", "New architecture violations were observed.", "새 아키텍처 위반을 확인했어요."],
  stale: ["Evidence out of date", "오래된 검증 근거", "Previous evidence no longer matches this project state.", "이전 검증 근거가 현재 프로젝트 상태와 달라요."],
  "missing-tests": ["Required tests not run", "필수 테스트 미실행", "Required test groups still to run", "아직 실행하지 않은 필수 테스트 그룹"],
  manual: ["Manual review needed", "수동 검토 필요", "Some requirements need your review.", "직접 확인해야 하는 요구사항이 있어요."],
  approval: ["Contract approval needed", "계약 승인 대기", "Review the draft change contract.", "변경 계약 초안을 검토해 주세요."],
  activation: ["Contract approved", "계약 승인됨", "Activate the approved contract to start.", "승인된 계약을 활성화하면 작업을 시작할 수 있어요."],
  decision: ["Verified · decision needed", "검증 충족 · 판단 대기", "Required checks passed. Review the results before accepting.", "필수 검증을 충족했어요. 결과를 검토하고 수용 여부를 결정해 주세요."],
  accepted: ["Verified · accepted", "검증 충족 · 수용됨", "You accepted the verified results.", "검증을 충족한 결과를 수용했어요."],
  exception: ["Exception accepted", "예외 수용됨", "You accepted an exception. Some checks remain unresolved.", "예외를 수용했으며 아직 확인할 항목이 있어요."],
  incomplete: ["Verification needed", "검증 필요", "Review the outstanding contract requirements.", "아직 확인해야 할 계약 조건을 살펴보세요."],
  closed: ["No project open", "열린 프로젝트 없음", "Open a CodeMind project to see its status.", "CodeMind에서 프로젝트를 열면 상태를 볼 수 있어요."],
  unavailable: ["Status unavailable", "상태 확인 중", "Waiting for current project information.", "최신 프로젝트 정보를 확인하고 있어요."],
};

export const labels = (language, reason, count = 0, exception = false) => {
  const ko = language === "ko";
  const values = messages[reason] ?? messages.unavailable;
  const note = reason === "missing-tests" ? (ko ? values[3] + " " + count + "개" : values[2] + " " + count) : values[ko ? 3 : 2];
  return { title: values[ko ? 1 : 0], note: note + (exception && reason !== "exception" ? (ko ? " 예외가 기록됐어요." : " An exception was recorded.") : "") };
};

const korean = {
  "Desktop Companion": "데스크톱 컴패니언", "Enable Mindy": "Mindy 켜기", "Always on top": "항상 위에 표시",
  "Character size": "캐릭터 크기", small: "작게", medium: "보통", large: "크게", "Show Mindy": "Mindy 표시",
  "Hide Mindy": "Mindy 숨기기", "Disable Mindy": "Mindy 비활성화", "Open CodeMind": "CodeMind 열기",
  "View current status": "현재 상태 보기", "Pause notifications": "알림 일시 중지", "Show speech bubbles": "말풍선 표시",
  "Important notifications only": "중요 알림만 표시", "Animate character": "캐릭터 애니메이션", "Reduce motion": "모션 줄이기",
  "Reset position": "기본 위치로 이동", "Appearance": "외형", "Preview": "미리보기", "Custom PNG": "사용자 PNG",
  "Custom pose sheet": "사용자 포즈 시트", "Default Mindy": "기본 Mindy", "Import PNG": "PNG 가져오기",
  "Import pose sheet": "포즈 시트 가져오기", "Restore default appearance": "기본 외형 복원",
  "Use a PNG up to 8 MB and 2048 × 2048 pixels. Transparency is supported.": "최대 8MB, 2048 × 2048픽셀의 PNG를 사용하세요. 투명 배경을 지원합니다.",
  "For poses, use eight equal square cells in four columns and two rows.": "포즈 시트는 동일한 정사각형 칸 8개를 4열 2행으로 배치하세요.",
  "PNG format": "PNG 파일 형식",
  "The top row shows idle, activity, review and verification. The bottom row shows violation, attention, verified and disconnected.":
    "위 행은 대기, 최근 활동, 검토, 검증 순서입니다. 아래 행은 위반, 확인 필요, 검증 충족, 연결 없음 순서입니다.",
  "Recent notifications": "최근 알림", "Notifications appear here as project status changes.": "프로젝트 상태가 바뀌면 여기에 알림이 표시됩니다.",
  "Choose a valid PNG up to 8 MB and 2048 × 2048 pixels.": "최대 8MB, 2048 × 2048픽셀의 올바른 PNG를 선택하세요.",
  "Use a 4 × 2 PNG sheet with eight equal square cells.": "정사각형 칸 8개를 4열 2행으로 배치한 PNG를 사용하세요.",
  "Choose a PNG image or a PNG pose sheet.": "PNG 이미지 또는 PNG 포즈 시트를 선택하세요.",
  "Show current CodeMind status": "현재 CodeMind 상태 열기",
};

export const translate = (language, value) => language === "ko" ? korean[value] ?? value : value;
