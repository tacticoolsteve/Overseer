; Vault-Tec theme for the setup wizard.
; Modern UI reads these before it makes the pages, so the wizard is dark blue
; with amber and cream text. The sidebar and the header bar carry the art.
!define MUI_BGCOLOR "0D1D2E"
!define MUI_TEXTCOLOR "F7ECD4"

!define MUI_WELCOMEPAGE_TITLE "VAULT-TEC MANAGER SETUP"
!define MUI_WELCOMEPAGE_TEXT "This program puts Vault-Tec Manager on your computer.$\r$\n$\r$\nPick the folder on the next pages. Keep your mods, downloads and profiles in that folder.$\r$\n$\r$\nPress Next to start."

!define MUI_FINISHPAGE_TITLE "INSTALLATION COMPLETE"
!define MUI_FINISHPAGE_TEXT "Vault-Tec Manager is ready.$\r$\n$\r$\nPress Finish to close this program. You can start the app now with the box below."
!define MUI_FINISHPAGE_RUN_TEXT "Start Vault-Tec Manager"

; The install page: dark details list with cream text and a colored bar.
!define MUI_INSTFILESPAGE_COLORS "0xF7ECD4 0x0D1D2E"
!define MUI_INSTFILESPAGE_PROGRESSBAR "colored"

!define MUI_UNWELCOMEPAGE_TITLE "REMOVE VAULT-TEC MANAGER"
!define MUI_UNWELCOMEPAGE_TEXT "This program removes Vault-Tec Manager from your computer.$\r$\n$\r$\nYour mods, downloads, profiles and settings stay in the install folder.$\r$\n$\r$\nPress Next to start."

; Default install folder for the Vault-Tec Manager setup wizard.
; It keeps the old folder name, so an update finds the mods and profiles.
; The user can still pick another folder on the wizard page.
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Vault Manager"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Vault Manager"
  SetRegView 32
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Vault Manager"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "D:\Vault Manager"
!macroend

; The old uninstaller removes the whole install folder by default.
; That deletes mods, downloads, profiles and settings.
; This version removes the program files only, so an update keeps your data.
!macro customRemoveFiles
  SetOutPath $TEMP
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete "$INSTDIR\Vault Manager.exe"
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
