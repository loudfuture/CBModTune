@echo off
rem CBModTune (anciennement MEM) : remise à zéro « premier lancement » (docs/launcher.md, « Remise à zéro »).
rem À poser à côté de CBModTune.exe (ou d'un ancien MEM.exe). Efface ce que l'application a enregistré dans ce dossier :
rem   .storage\  ton profil (choix, journal, compte Nexus)
rem   .tmp\      cache de la fenêtre WebView2, taille et position de la fenêtre
rem   %APPDATA%\CBModTune.exe et %APPDATA%\MEM.exe  cache du navigateur intégré (WebView2), un par nom d'exe
rem   CBModTune.exe.old/.new, MEM.exe.old/.new, resources.neu.new  restes d'une mise à jour
rem   staging\  archives ouvertes pendant une installation (dossier de travail)
rem Garde installs\ et backups\ : sans eux, l'application ne pourrait plus désinstaller les mods copiés dans le jeu.
rem Ne touche ni au jeu, ni à CBModTune.exe ou MEM.exe, ni aux mods téléchargés, ni aux fichiers enregistrés ailleurs.
rem   Reinitialiser-CBModTune.cmd        demande confirmation
rem   Reinitialiser-CBModTune.cmd /oui   sans question (pour les scripts)
setlocal
chcp 65001 >nul
title CBModTune : remise à zéro
set "AUTO="
set "ECHEC="
if /i "%~1"=="/oui" set "AUTO=1"
set "DIR=%~dp0"
set "WV=%APPDATA%\CBModTune.exe"
set "WVOLD=%APPDATA%\MEM.exe"
set "EXE="
if exist "%DIR%MEM.exe" set "EXE=MEM.exe"
if exist "%DIR%CBModTune.exe" set "EXE=CBModTune.exe"

echo.
echo  CBModTune : remise à zéro, comme au premier lancement
echo  -----------------------------------------------------
echo  Dossier : %DIR%
echo  Ce fichier efface ce que CBModTune a enregistré dans ce dossier :
echo    - ton profil (tes choix, ton journal, ta clé Nexus) : .storage
echo    - le cache de la fenêtre, sa taille et sa position : .tmp, %WV% et %WVOLD%
echo    - les restes d'une mise à jour (CBModTune.exe.old, MEM.exe.old...) et le dossier de travail staging
echo  Il garde installs et backups : ils servent à désinstaller les mods copiés dans le jeu.
echo  Il ne touche pas au jeu, ni à CBModTune.exe (ou MEM.exe), ni aux mods téléchargés.
echo  Pour garder ton profil : dans CBModTune, Profil, puis « Enregistrer dans un fichier », avant de continuer.
echo.

if not defined EXE (
  echo  CBModTune.exe n'est pas dans ce dossier. Pose ce fichier à côté de CBModTune.exe puis relance-le.
  set "ECHEC=1"
  goto fin
)

if not exist "%DIR%.storage" if not exist "%DIR%.tmp" if not exist "%WV%" if not exist "%WVOLD%" if not exist "%DIR%staging" if not exist "%DIR%CBModTune.exe.old" if not exist "%DIR%CBModTune.exe.new" if not exist "%DIR%MEM.exe.old" if not exist "%DIR%MEM.exe.new" (
  echo  Rien à effacer : CBModTune n'a encore rien enregistré ici.
  goto fin
)

set "OUVERT="
tasklist /fi "imagename eq CBModTune.exe" /nh 2>nul | find /i "CBModTune.exe" >nul
if not errorlevel 1 set "OUVERT=1"
tasklist /fi "imagename eq MEM.exe" /nh 2>nul | find /i "MEM.exe" >nul
if not errorlevel 1 set "OUVERT=1"
if defined OUVERT (
  echo  CBModTune est ouvert. Ferme-le puis relance ce fichier.
  set "ECHEC=1"
  goto fin
)

if not defined AUTO (
  choice /c ON /n /m " Tout effacer ? O = oui, N = non : "
  if errorlevel 2 (
    echo  Rien n'a été effacé.
    goto fin
  )
)

if exist "%DIR%.storage" rmdir /s /q "%DIR%.storage"
if exist "%DIR%.tmp" rmdir /s /q "%DIR%.tmp"
if exist "%DIR%staging" rmdir /s /q "%DIR%staging"
if exist "%WV%" rmdir /s /q "%WV%"
if exist "%WVOLD%" rmdir /s /q "%WVOLD%"
for %%F in (CBModTune.exe.old CBModTune.exe.new MEM.exe.old MEM.exe.new resources.neu.new) do if exist "%DIR%%%F" del /f /q "%DIR%%%F"
if exist "%DIR%.storage" set "ECHEC=1"
if exist "%DIR%.tmp" set "ECHEC=1"
if defined ECHEC (
  echo  Une partie n'a pas pu être effacée. Ferme CBModTune et réessaie.
  goto fin
)
echo  C'est fait. Lance %EXE% : il démarre comme la toute première fois.

:fin
echo.
if not defined AUTO pause
if defined ECHEC exit /b 1
exit /b 0
