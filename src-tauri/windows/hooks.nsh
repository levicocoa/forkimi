!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Checking HEVC video codec (needed for 4K playback)..."
  ExecWait 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\install-hevc.ps1"' $0
  DetailPrint "HEVC codec setup finished (result $0)."
!macroend
