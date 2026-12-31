; Remove the per-user startup entry created by Monochrome's Settings toggle.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Monochrome"
!macroend
