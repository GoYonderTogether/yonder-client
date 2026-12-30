!include WinVer.nsh
!include x64.nsh

; Tauri sets both flags before invoking this macro in .onInit. MUI normally
; prompts on /P updates without a saved language and hides the manual choice
; after the first install. Keep its registry and language list for both paths.
!macroundef MUI_LANGDLL_DISPLAY
!macro MUI_LANGDLL_DISPLAY
  ; MUI_UNGETLANGUAGE already restores the saved language or defaults to the OS.
  !ifndef __UNINSTALL__
    !insertmacro MUI_LANGDLL_VARIABLES
    ReadRegStr $mui.LangDLL.RegistryLanguage "${MUI_LANGDLL_REGISTRY_ROOT}" "${MUI_LANGDLL_REGISTRY_KEY}" "${MUI_LANGDLL_REGISTRY_VALUENAME}"
    ${If} $mui.LangDLL.RegistryLanguage != ""
      StrCpy $LANGUAGE $mui.LangDLL.RegistryLanguage
    ${EndIf}

    ${IfNot} ${Silent}
    ${AndIf} $PassiveMode != 1
    ${AndIf} $UpdateMode != 1
      LangDLL::LangDialog "Yonder" "请选择安装语言 / Select a language" A ${MUI_LANGDLL_LANGUAGES} ""
      Pop $LANGUAGE
      ${If} $LANGUAGE == "cancel"
        Abort
      ${EndIf}
    ${EndIf}

    ; .onInit runs before Tauri offers to uninstall the previous version.
    ${IfNot} ${AtLeastWin10}
    ${OrIfNot} ${RunningX64}
      ${IfNot} ${Silent}
      ${AndIf} $PassiveMode != 1
      ${AndIf} $UpdateMode != 1
        ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
          MessageBox MB_OK|MB_ICONSTOP "Yonder 桌面版需要 64 位 Windows 10 或更高版本。$\r$\n请用手机打开 https://yonderbot.net/download 下载手机版。"
        ${Else}
          MessageBox MB_OK|MB_ICONSTOP "Yonder desktop requires 64-bit Windows 10 or later.$\r$\nVisit https://yonderbot.net/download on your phone to get the mobile app."
        ${EndIf}
      ${EndIf}
      SetErrorLevel 1633 ; ERROR_INSTALL_PLATFORM_UNSUPPORTED
      Abort
    ${EndIf}
  !endif
!macroend

; Older uninstallers may leave a running browser helper behind. Work only in
; the chosen install directory, including on manual reinstalls and /UPDATE.
Var YonderMovedBsk
!macro YONDER_CLEAN_BSK
  Delete "$INSTDIR\browser-skill\bsk.exe.yonder-*.old"
  ; An older process may still be using its image. Retry on the next setup.
  ClearErrors
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro YONDER_CLEAN_BSK
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrCpy $YonderMovedBsk ""
  !insertmacro YONDER_CLEAN_BSK
  IfFileExists "$INSTDIR\browser-skill\bsk.exe" 0 yonder_bsk_ready
  Push $0
  ; Open for writing without truncating. Leave a writable helper untouched.
  FileOpen $0 "$INSTDIR\browser-skill\bsk.exe" a
  IfErrors yonder_bsk_busy
  FileClose $0
  Goto yonder_bsk_done

  yonder_bsk_busy:
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    StrCpy $YonderMovedBsk "$INSTDIR\browser-skill\bsk.exe.yonder-$0.old"
    ClearErrors
    Rename "$INSTDIR\browser-skill\bsk.exe" "$YonderMovedBsk"
    IfErrors 0 yonder_bsk_done
    SetErrorLevel 32
    ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
      Abort "无法替换 Yonder 浏览器组件。请关闭 Yonder 并检查安装目录写入权限后重试。"
    ${Else}
      Abort "Cannot replace the Yonder browser helper. Close Yonder and check installation folder permissions before retrying."
    ${EndIf}
  yonder_bsk_done:
    Pop $0
  yonder_bsk_ready:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !ifmacrodef YONDER_VERIFY_SIGNATURE
    !insertmacro YONDER_VERIFY_SIGNATURE
  !endif

  ; Ignoring a failed copy must not turn a missing replacement into success.
  ${If} $YonderMovedBsk != ""
    IfFileExists "$INSTDIR\browser-skill\bsk.exe" yonder_bsk_replaced
    Rename "$YonderMovedBsk" "$INSTDIR\browser-skill\bsk.exe"
    Goto yonder_install_failed
    yonder_bsk_replaced:
    Delete "$YonderMovedBsk"
  ${EndIf}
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
    ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
      Abort "Yonder 安装未完成。请检查文件权限和安全软件日志。"
    ${Else}
      Abort "Yonder installation incomplete. Check file permissions and security software logs."
    ${EndIf}
  yonder_install_verified:
!macroend
