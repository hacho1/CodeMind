# First-use test protocol

Recruit three to five developers who have not used CodeMind. Give each participant the recorded Windows x64 artifact, its SHA-256 and a fresh Inventory workspace. For a 1.0.1 to 1.0.2 comparison, keep the task, allowed summary file, protected pricing file, test and outcome criteria identical. Balance the order of the two versions when possible and reset the demo between attempts. Record the version, mode, language, screen scale and OS build. Obtain permission before recording and ask participants to keep private content out of view. Observe the first attempt before offering help.

| Task | What to observe |
| --- | --- |
| Install and launch CodeMind | Can the participant identify the expected package and reach the home screen? |
| Find and start the walkthrough | Do they choose **Try Demo** and find the guided controls? |
| Create and approve the demo contract | Can they explain the requested UI change and identify both the allowed and protected locations? |
| Inspect the actual change | Can they find the changed path and describe what the baseline shows? |
| Find the required test gap | Can they say whether the test ran and find the matching report? |
| Review and run the test | Can they identify what will run before selecting approval? |
| Interpret the result | Can they name what the test covered and what remains outside the evidence? |
| Record a decision | Can they use the actual approval control and find the stored decision? |
| Open a different trusted project | Can they select a project, choose scope, and find **Define** again? |
| Explore Mindy (optional) | Can they enable the window, interpret the current status and navigate back to the evidence? Report this separately from the core tasks. |

Use these fields for each task. Completion is **unaided**, **with help**, or **not completed**. Time is elapsed active minutes and seconds from the task prompt to completion or abandonment. Log each help request separately.

Record UI actions used to reach an approved contract, sidebar destinations opened, whether the participant recognizes the separate protection violation and unrun test, the execution decision, and whether they can find their stored final judgment. Run the prepared coding edit at the same point in each version. Keep simulated role sessions and automated timings separate from this participant log.

| Participant ID | Task | Completion | Time | Help requests | Confusing term or interpretation | Issue or suggestion |
| --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |

At the end, ask the participant to describe the difference between a test which did not run, a test which failed, stale evidence, and an exception accepted by a user. Collect the participant's own words. Note which errors impeded completion, which paths they used, and whether they could recover. Report exact participant and task counts with durations and any assistance. This form records no participant results until sessions are actually run.

For the release review, prioritize first-attempt failures to install, approve the scope, recognize a missing test, or take the final decision. Keep automation results in the validation report and record human sessions here only after participation.

## 참가자에게 보여 줄 과제

재고 데모의 요약 화면을 개선하려고 합니다. 수정할 곳은 `src/ui/summary.ts`이고, 가격을 계산하는 `src/service/value.ts`는 유지해야 합니다. 완료 전에 `test/inventory.test.mjs`로 확인해야 합니다.

1. 작업 범위를 작성하고 승인해 주세요. 수정해도 되는 파일과 보호할 파일을 각각 말해 주세요.
2. 진행자가 예제 수정을 적용한 뒤 실제 변경과 아직 실행하지 않은 테스트를 찾아 주세요.
3. 실행할 테스트를 확인하고 승인해 주세요. 실행 결과가 나온 뒤 어떤 판단을 내릴지 기록해 주세요.
4. 두 번째 데모에서 가격 계산 파일의 보호 위반을 찾아 변경 전후를 비교해 주세요. 어떤 근거가 있어야 다시 승인할 수 있는지 설명해 주세요.

진행자는 각 버전에서 같은 요청을 제시하고 승인, 위반 발견, 테스트 실행과 최종 판단까지 걸린 시간과 도움 요청을 따로 기록합니다.
