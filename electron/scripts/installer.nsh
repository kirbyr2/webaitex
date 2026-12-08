; WebAiTeX's installer additions (electron-builder includes this file):
; the webaitex:// link handler for the current user, as the app's File menu
; integration writes it (src/shared/integration.js; WebAiTeXApp names its owner).
!macro customInstall
  WriteRegStr HKCU "Software\Classes\webaitex" "" "URL:WebAiTeX Link"
  WriteRegStr HKCU "Software\Classes\webaitex" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\webaitex" "WebAiTeXApp" "WebAiTeX"
  WriteRegStr HKCU "Software\Classes\webaitex\DefaultIcon" "" '"$INSTDIR\webaitex-desktop.exe",0'
  WriteRegStr HKCU "Software\Classes\webaitex\shell\open\command" "" '"$INSTDIR\webaitex-desktop.exe" "%1"'
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "Software\Classes\webaitex" "WebAiTeXApp"
  StrCmp $0 "WebAiTeX" 0 +2
    DeleteRegKey HKCU "Software\Classes\webaitex"
!macroend
