!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Give Windows a bounded interval to release the executable after the app exits.
    Push $0
    StrCpy $0 24
    codemindRemoveExecutable:
      IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 codemindExecutableRemoved
      ClearErrors
      Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 codemindExecutableRemoved
      IntOp $0 $0 - 1
      IntCmp $0 0 codemindExecutableBusy
      Sleep 250
      Goto codemindRemoveExecutable
    codemindExecutableBusy:
      Pop $0
      ${if} $LANGUAGE == 1042
        DetailPrint "CodeMind.exe를 사용 중입니다. CodeMind를 닫고 다시 제거하세요."
      ${else}
        DetailPrint "CodeMind.exe is still in use. Close CodeMind and try uninstalling again."
      ${endif}
      SetErrorLevel 1
      Abort
    codemindExecutableRemoved:
      Pop $0
      ClearErrors
  ${endIf}
!macroend
