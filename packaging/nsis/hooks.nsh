!macro NSIS_HOOK_PREINSTALL
  ; Ensure any lingering KnitBox-bundled cloudflared.exe releases its file lock before copying
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -Command "[System.Diagnostics.Process]::GetProcessesByName(\"cloudflared\") | ForEach-Object { try { if ($$_.MainModule.FileName -like \"*KnitBox*\") { $$_.Kill() } } catch {} }"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -Command "[System.Diagnostics.Process]::GetProcessesByName(\"cloudflared\") | ForEach-Object { try { if ($$_.MainModule.FileName -like \"*KnitBox*\") { $$_.Kill() } } catch {} }"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Reset Desktop shortcut so Windows picks up updated icon cleanly on upgrades
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0

  ; Reset Start Menu shortcut icon as well
  !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
  ${If} $AppStartMenuFolder != ""
    Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
    CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ${Else}
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ${EndIf}

  ; Flush Windows Explorer shell icon cache (SHCNE_ASSOCCHANGED = 0x08000000)
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  IfFileExists "$SYSDIR\ie4uinit.exe" 0 +2
    Exec '"$SYSDIR\ie4uinit.exe" -show'
!macroend
