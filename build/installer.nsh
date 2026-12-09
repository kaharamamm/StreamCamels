; StreamCamels' changes to electron-builder's NSIS installer (picked up from build/ by name).

; Restart to update runs this installer with its window showing (desktop/main.ts, installUpdate), so the progress bar
; is on screen while the files go in instead of nothing. An update then opens StreamCamels by itself instead
; of stopping on the last page; a first install keeps that page with its "Run StreamCamels" box.
!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function OpenAppAfterUpdate
    ${if} ${isUpdated}
      Call StartApp
      Abort
    ${endif}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE OpenAppAfterUpdate
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; An update keeps the install it replaces (for this user, or for everyone) instead of asking again who it is for.
!macro customInstallMode
  ${if} ${isUpdated}
    ${if} $hasPerMachineInstallation == "1"
    ${andIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${else}
      StrCpy $isForceCurrentInstall "1"
    ${endif}
  ${endif}
!macroend
