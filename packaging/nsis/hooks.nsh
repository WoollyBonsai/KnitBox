!macro NSIS_HOOK_PREINSTALL
  ; Ensure any lingering KnitBox-bundled cloudflared.exe releases its file lock before copying
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -Command "[System.Diagnostics.Process]::GetProcessesByName(\"cloudflared\") | ForEach-Object { try { if ($$_.MainModule.FileName -like \"*KnitBox*\") { $$_.Kill() } } catch {} }"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -Command "[System.Diagnostics.Process]::GetProcessesByName(\"cloudflared\") | ForEach-Object { try { if ($$_.MainModule.FileName -like \"*KnitBox*\") { $$_.Kill() } } catch {} }"'
  Delete "$INSTDIR\icons\knitbox-*.ico"
!macroend

!macro KNITBOX_FLUSH_ICON_CACHE
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  ${If} ${FileExists} "$SYSDIR\ie4uinit.exe"
    Exec '"$SYSDIR\ie4uinit.exe" -ClearIconCache'
    Exec '"$SYSDIR\ie4uinit.exe" -show'
  ${EndIf}
!macroend

!macro KNITBOX_REFRESH_DESKTOP_SHORTCUT
  ; Clean legacy shortcut name from 0.1.x releases as well as current product name
  Delete "$DESKTOP\KnitBox.lnk"
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\knitbox-${VERSION}.ico" 0
  !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  ; Prevent Finish-page "Create desktop shortcut" checkbox from resetting icon back to knitbox.exe,0
  !ifdef MUI_FINISHPAGE_SHOWREADME_FUNCTION
    !undef MUI_FINISHPAGE_SHOWREADME_FUNCTION
  !endif
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION KnitBoxCreateDesktopShortcut
Function KnitBoxCreateDesktopShortcut
  !insertmacro KNITBOX_REFRESH_DESKTOP_SHORTCUT
  !insertmacro KNITBOX_FLUSH_ICON_CACHE
FunctionEnd
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Point shortcuts to a versioned .ico file so Windows Explorer never serves stale IconCache entries
  Delete "$INSTDIR\icons\knitbox-*.ico"
  CopyFiles /SILENT "$INSTDIR\icons\icon.ico" "$INSTDIR\icons\knitbox-${VERSION}.ico"

  ; Refresh Desktop shortcut for the active install context
  !insertmacro KNITBOX_REFRESH_DESKTOP_SHORTCUT

  ; Refresh Start Menu shortcut icon as well
  !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
  ${If} $AppStartMenuFolder != ""
    Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
    CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\knitbox-${VERSION}.ico" 0
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  ${Else}
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\knitbox-${VERSION}.ico" 0
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}

  !insertmacro KNITBOX_FLUSH_ICON_CACHE
!macroend
