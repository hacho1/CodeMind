# Desktop Companion · Mindy

Mindy is CodeMind’s optional desktop status window. It reads the selected workspace’s current contract, verification, review, and task status. It starts disabled in a new profile and in an upgraded 0.9.0 profile. The 0.9.1 profile already has a companion preference that CodeMind reads on upgrade.

## Enable and customize

Open **Settings → Desktop Companion → Enable Mindy**. Choose the window size, always-on-top, speech bubbles, important notifications, or reduced motion. You can pause notifications while keeping the current status visible. The session keeps recent notifications for the selected project.

| Import option | File layout |
| --- | --- |
| **Import PNG** | One PNG, optionally with a transparent background. Mindy uses it for every state. |
| **Import pose sheet** | A PNG with four columns and two rows of equally sized square cells, at least 16 pixels per cell. |

Use a file of up to 8 MB and 2048 × 2048 pixels. The first row of the sheet is **Idle**, **Working**, **Reviewing**, **Verifying**. The second row is **Violation**, **Attention**, **Verified**, **Disconnected**. The preview shows the idle cell. Mindy selects the matching cell as the project status changes.

The file chooser opens from CodeMind settings. CodeMind saves a re-encoded copy in the local user profile and restores it after restart. Both transparent and opaque PNGs are supported. The app checks the size and PNG header before decoding and discards original metadata from the saved copy. **Restore default appearance** restores the original cream-and-lavender cat. Your original file stays unchanged. Imported art stays local. Obtain any rights needed before sharing the artwork publicly.

## Read the status

| Mindy status | Observation | Opens |
| --- | --- | --- |
| Idle | No recent activity or a registered task awaiting activity | Overview or Task Center |
| Working | A task is in progress and a recent code change or successful local MCP call was observed | Guided Workflow |
| Reviewing | A current Arena is awaiting submissions or has published its reports | Arena |
| Verifying | CodeMind has an active verification run | Unified Verification or Change Guardian |
| Violation | A current contract boundary or required check has failed, or the Guardian baseline establishes a new architecture violation | Change Contract or Architecture Guardian |
| Attention | A required test was skipped, evidence is stale, verification remains incomplete, or the user needs to review or approve something | Unified Verification or Change Contract |
| Verified | The current approved requirements and boundaries have matching evidence. The label also indicates whether you accepted the result. | Unified Verification |
| Disconnected | No workspace is open or CodeMind cannot confirm project status | Overview or home |

Mindy preserves an observed failure when you accept an exception and when another verification runs on matching source. A stale report cannot produce a verified state. During sealed Arena review only the wait phase is visible. The window receives no participant reports, finding counts, file paths, or source extracts. The activity state makes a claim about observed local activity.

## Move, open, or hide the window

Drag the handle with three dots to move Mindy. Select the character or status to bring CodeMind to the corresponding view. A double-click also opens the view. The context menu offers quick access to settings and **Hide Mindy**. Use **Show Mindy** from Settings to restore it the same session. Closing CodeMind also closes Mindy.

The original cat blinks, sways its tail, and dozes in Idle. It types during activity, uses a magnifier in review, and checks a list during verification. Violations and verified results play a short reaction when the state changes. Reduced motion uses the stable pose. Imported sheets select one static pose per state and can participate in the general window’s reaction motion. Hiding Mindy closes its companion renderer for the session. The detection and test limits are in [1.0 validation](1.0_VALIDATION.md).

## 로컬 사용 안내

**설정 → 데스크톱 컴패니언 → Mindy 켜기**에서 켤 수 있습니다. **PNG 가져오기**는 모든 상태에 같은 외형을 적용합니다. **포즈 시트 가져오기**는 같은 크기의 정사각형 8칸을 4열 2행으로 배치한 PNG를 받습니다. 위 행은 대기, 최근 활동, 검토, 검증 순서입니다. 아래 행은 위반, 확인 필요, 검증 충족, 연결 없음 순서입니다. 투명 배경을 지원하며 가져온 외형은 재실행 후에도 적용됩니다. **기본 외형 복원**으로 기본 고양이로 돌아갈 수 있습니다.

세 점 손잡이로 옮기고 캐릭터를 누르면 해당 검증 화면이 열립니다. 필수 테스트 실행, 계약 승인, 예외 수용은 CodeMind의 해당 화면에서 할 수 있습니다.
