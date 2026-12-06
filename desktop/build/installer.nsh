; 1.6.6: al DESINSTALAR (no en una actualización, que también pasa por aquí) se quita el certificado de RTG
; de los almacenes del usuario, por huella. Si no está, certutil falla y no pasa nada.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec 'certutil.exe -user -delstore TrustedPublisher C2BF7ED83904BA267B9706BBECC9193FCD7D65DD'
    Pop $0
    nsExec::Exec 'certutil.exe -user -delstore Root C2BF7ED83904BA267B9706BBECC9193FCD7D65DD'
    Pop $0
  ${endIf}
!macroend
