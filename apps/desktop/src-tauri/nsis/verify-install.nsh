!macro NSIS_HOOK_POSTINSTALL
  !ifmacrodef YONDER_VERIFY_SIGNATURE
    !insertmacro YONDER_VERIFY_SIGNATURE
  !endif

  ; Compare the actual PE resources, not the long semver patch as a 16-bit field.
  !getdllversion /packed "${MAINBINARYSRCPATH}" YONDER_PE_
  Push $0
  Push $1
  ClearErrors
  GetDLLVersion "$INSTDIR\${MAINBINARYNAME}.exe" $0 $1
  IfErrors yonder_install_failed
  IntCmpU $0 ${YONDER_PE_HIGH} 0 yonder_install_failed yonder_install_failed
  IntCmpU $1 ${YONDER_PE_LOW} 0 yonder_install_failed yonder_install_failed

  ; A blocked WriteUninstaller may leave the previous release in place.
  ; NSIS stamps both setup and uninstall with the same VIProductVersion.
  Push $2
  Push $3
  GetDLLVersion "$EXEPATH" $2 $3
  IfErrors yonder_install_failed
  GetDLLVersion "$INSTDIR\uninstall.exe" $0 $1
  IfErrors yonder_install_failed
  IntCmpU $0 $2 0 yonder_install_failed yonder_install_failed
  IntCmpU $1 $3 0 yonder_install_failed yonder_install_failed
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Goto yonder_install_verified

  yonder_install_failed:
    SetErrorLevel 2
    Abort "Yonder installation incomplete. Check file permissions and security software logs."
  yonder_install_verified:
!macroend
