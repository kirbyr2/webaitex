; WebAiTeX's installer additions (electron-builder includes this file; it is
; UTF-8 with a BOM, so that NSIS reads the translations right):
;   - the shortcut page after the folder page: "Create a desktop shortcut", on
;     for a first install; when installed before, as it was (the shortcut on
;     the desktop or not), which a silent install (/S) keeps too;
;   - leaving that page, the folder must be one this user can write
;     (no administrator rights are asked for), else back to the folder page;
;   - InstallLocation in the uninstall entry, which the docs' update commands read;
;   - the webaitex:// link handler for the current user, as the app's File menu
;     integration writes it (src/shared/integration.js; WebAiTeXApp names its owner);
;   - uninstalling (not updating) removes the desktop shortcut.
; Strings in WebAiTeX's seven languages (installer.mjs's INSTALLER_LANGUAGES).

!ifndef BUILD_UNINSTALLER
  Var webaitexDesktopShortcut ; "1": create it
  Var webaitexCheckbox
!endif

!macro customHeader
  !ifndef BUILD_UNINSTALLER
    LangString webaitexShortcutsTitle ${LANG_ENGLISH} "Shortcuts"
    LangString webaitexShortcutsSubtitle ${LANG_ENGLISH} "Choose where WebAiTeX can be started from."
    LangString webaitexDesktopShortcut ${LANG_ENGLISH} "Create a desktop shortcut"
    LangString webaitexStartMenuNote ${LANG_ENGLISH} "WebAiTeX is always added to the Start menu: Windows notifications need it."
    LangString webaitexNotWritable ${LANG_ENGLISH} "You can't write to this folder without administrator rights, and WebAiTeX installs without them. Choose another folder."
    LangString webaitexShortcutsTitle ${LANG_SIMPCHINESE} "快捷方式"
    LangString webaitexShortcutsSubtitle ${LANG_SIMPCHINESE} "选择从哪里启动 WebAiTeX。"
    LangString webaitexDesktopShortcut ${LANG_SIMPCHINESE} "创建桌面快捷方式"
    LangString webaitexStartMenuNote ${LANG_SIMPCHINESE} "WebAiTeX 总会加入“开始”菜单：Windows 通知需要它。"
    LangString webaitexNotWritable ${LANG_SIMPCHINESE} "没有管理员权限就无法写入此文件夹，而 WebAiTeX 不使用管理员权限安装。请选择其他文件夹。"
    LangString webaitexShortcutsTitle ${LANG_TRADCHINESE} "捷徑"
    LangString webaitexShortcutsSubtitle ${LANG_TRADCHINESE} "選擇從哪裡啟動 WebAiTeX。"
    LangString webaitexDesktopShortcut ${LANG_TRADCHINESE} "建立桌面捷徑"
    LangString webaitexStartMenuNote ${LANG_TRADCHINESE} "WebAiTeX 一律會加入「開始」功能表：Windows 通知需要它。"
    LangString webaitexNotWritable ${LANG_TRADCHINESE} "沒有系統管理員權限就無法寫入此資料夾，而 WebAiTeX 不使用系統管理員權限安裝。請選擇其他資料夾。"
    LangString webaitexShortcutsTitle ${LANG_JAPANESE} "ショートカット"
    LangString webaitexShortcutsSubtitle ${LANG_JAPANESE} "WebAiTeX を起動する場所を選びます。"
    LangString webaitexDesktopShortcut ${LANG_JAPANESE} "デスクトップにショートカットを作成"
    LangString webaitexStartMenuNote ${LANG_JAPANESE} "WebAiTeX は常にスタートメニューに追加されます（Windows の通知に必要です）。"
    LangString webaitexNotWritable ${LANG_JAPANESE} "このフォルダーには管理者権限なしでは書き込めません。WebAiTeX は管理者権限なしでインストールします。別のフォルダーを選んでください。"
    LangString webaitexShortcutsTitle ${LANG_FRENCH} "Raccourcis"
    LangString webaitexShortcutsSubtitle ${LANG_FRENCH} "Choisissez d’où lancer WebAiTeX."
    LangString webaitexDesktopShortcut ${LANG_FRENCH} "Créer un raccourci sur le bureau"
    LangString webaitexStartMenuNote ${LANG_FRENCH} "WebAiTeX est toujours ajouté au menu Démarrer : les notifications de Windows en ont besoin."
    LangString webaitexNotWritable ${LANG_FRENCH} "Vous ne pouvez pas écrire dans ce dossier sans droits d’administrateur, et WebAiTeX s’installe sans eux. Choisissez un autre dossier."
    LangString webaitexShortcutsTitle ${LANG_GERMAN} "Verknüpfungen"
    LangString webaitexShortcutsSubtitle ${LANG_GERMAN} "Wählen Sie, wo WebAiTeX gestartet werden kann."
    LangString webaitexDesktopShortcut ${LANG_GERMAN} "Desktopverknüpfung erstellen"
    LangString webaitexStartMenuNote ${LANG_GERMAN} "WebAiTeX wird immer zum Startmenü hinzugefügt: Windows-Benachrichtigungen brauchen es."
    LangString webaitexNotWritable ${LANG_GERMAN} "In diesen Ordner können Sie ohne Administratorrechte nicht schreiben, und WebAiTeX wird ohne sie installiert. Wählen Sie einen anderen Ordner."
    LangString webaitexShortcutsTitle ${LANG_RUSSIAN} "Ярлыки"
    LangString webaitexShortcutsSubtitle ${LANG_RUSSIAN} "Выберите, откуда можно запускать WebAiTeX."
    LangString webaitexDesktopShortcut ${LANG_RUSSIAN} "Создать ярлык на рабочем столе"
    LangString webaitexStartMenuNote ${LANG_RUSSIAN} "WebAiTeX всегда добавляется в меню «Пуск»: это нужно для уведомлений Windows."
    LangString webaitexNotWritable ${LANG_RUSSIAN} "В эту папку нельзя записывать без прав администратора, а WebAiTeX устанавливается без них. Выберите другую папку."
  !endif
!macroend

!macro customInit
  StrCpy $webaitexDesktopShortcut "1"
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $0 != ""
    ${ifNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      StrCpy $webaitexDesktopShortcut "0"
    ${endif}
  ${endif}
!macroend

!macro customPageAfterChangeDir
  !include nsDialogs.nsh
  Page custom webaitexShortcutPage webaitexShortcutPageLeave

  Function webaitexShortcutPage
    ${if} ${isUpdated}
      Abort
    ${endif}
    !insertmacro MUI_HEADER_TEXT "$(webaitexShortcutsTitle)" "$(webaitexShortcutsSubtitle)"
    nsDialogs::Create 1018
    Pop $0
    ${if} $0 == error
      Abort
    ${endif}
    ${NSD_CreateCheckbox} 0 0 100% 12u "$(webaitexDesktopShortcut)"
    Pop $webaitexCheckbox
    ${if} $webaitexDesktopShortcut == "1"
      ${NSD_Check} $webaitexCheckbox
    ${endif}
    ${NSD_CreateLabel} 0 22u 100% 24u "$(webaitexStartMenuNote)"
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function webaitexShortcutPageLeave
    ${NSD_GetState} $webaitexCheckbox $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $webaitexDesktopShortcut "1"
    ${else}
      StrCpy $webaitexDesktopShortcut "0"
    ${endif}
    ; Without administrator rights the folder must be one this user can write.
    ClearErrors
    CreateDirectory "$INSTDIR"
    FileOpen $0 "$INSTDIR\.webaitex-write-test" w
    ${if} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(webaitexNotWritable)$\r$\n$\r$\n$INSTDIR"
      ; Back to the folder page (NSIS: a negative relative page from a leave function, then Abort).
      SendMessage $HWNDPARENT 0x408 -1 0
      Abort
    ${endif}
    FileClose $0
    Delete "$INSTDIR\.webaitex-write-test"
  FunctionEnd
!macroend

!macro customInstall
  WriteRegStr HKCU "Software\Classes\webaitex" "" "URL:WebAiTeX Link"
  WriteRegStr HKCU "Software\Classes\webaitex" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\webaitex" "WebAiTeXApp" "WebAiTeX"
  WriteRegStr HKCU "Software\Classes\webaitex\DefaultIcon" "" '"$INSTDIR\webaitex-desktop.exe",0'
  WriteRegStr HKCU "Software\Classes\webaitex\shell\open\command" "" '"$INSTDIR\webaitex-desktop.exe" "%1"'
  WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"
  ${if} $webaitexDesktopShortcut == "1"
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  ${elseif} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
    WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endif}
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "Software\Classes\webaitex" "WebAiTeXApp"
  StrCmp $0 "WebAiTeX" 0 +2
    DeleteRegKey HKCU "Software\Classes\webaitex"
  ${ifNot} ${isUpdated}
    WinShell::UninstShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk"
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endif}
!macroend
