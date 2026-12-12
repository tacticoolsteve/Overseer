; Default install folder for the Vault Manager setup wizard.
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
