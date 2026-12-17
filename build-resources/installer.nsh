; Overseer theme for the setup wizard.
; Modern UI reads these before it makes the pages, so the wizard is neutral:
; white pages with black text. The sidebar and the header bar carry the art.
!define MUI_BGCOLOR "FFFFFF"
!define MUI_TEXTCOLOR "111111"
!define MUI_HEADER_TEXTCOLOR "111111"

!define MUI_WELCOMEPAGE_TITLE "OVERSEER SETUP"
!define MUI_WELCOMEPAGE_TEXT "This program puts Overseer on your computer.$\r$\n$\r$\nPick the folder on the next pages. Keep your mods, downloads and profiles in that folder.$\r$\n$\r$\nPress Next to start."

!define MUI_FINISHPAGE_TITLE "INSTALLATION COMPLETE"
!define MUI_FINISHPAGE_TEXT "Overseer is ready.$\r$\n$\r$\nPress Finish to close this program. Overseer starts and opens the first time setup."
!define MUI_FINISHPAGE_RUN_TEXT "Start Overseer"

; The install page: black details list on white with a colored bar.
!define MUI_INSTFILESPAGE_COLORS "0x111111 0xFFFFFF"
!define MUI_INSTFILESPAGE_PROGRESSBAR "colored"

!define MUI_UNWELCOMEPAGE_TITLE "REMOVE OVERSEER"
!define MUI_UNWELCOMEPAGE_TEXT "This program removes Overseer from your computer.$\r$\n$\r$\nYour mods, downloads, profiles and settings stay in the install folder.$\r$\n$\r$\nPress Next to start."

; Default install folder for the Overseer setup wizard.
; The D: drive is used when it is there, so the install sits beside the games.
; The user can still pick another folder on the wizard page.
!macro preInit
  IfFileExists "D:\*.*" 0 noDrive
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Overseer"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Overseer"
  SetRegView 32
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Overseer"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Overseer"
  noDrive:
!macroend

; The old uninstaller removes the whole install folder by default.
; That deletes mods, downloads, profiles and settings.
; This version removes the program files only, so an update keeps your data.
!macro customRemoveFiles
  SetOutPath $TEMP
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\Overseer.exe"
  Delete "$INSTDIR\Vault Manager.exe"
  Delete "$INSTDIR\Vault-Tec Manager.exe"
  Delete "$INSTDIR\LICENSE.electron.txt"
  Delete "$INSTDIR\LICENSES.chromium.html"
  Delete "$INSTDIR\icudtl.dat"
  Delete "$INSTDIR\v8_context_snapshot.bin"
  Delete "$INSTDIR\snapshot_blob.bin"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\version"
  Delete "$INSTDIR\resources\app.asar"
  Delete "$INSTDIR\resources\app.asar.unpacked\*.*"
  Delete "$INSTDIR\resources\*.yml"
  Delete "$INSTDIR\resources\*.json"
  RMDir /r "$INSTDIR\resources\app.asar.unpacked"
  RMDir "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
!macroend
