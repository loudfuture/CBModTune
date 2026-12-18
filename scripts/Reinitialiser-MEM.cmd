@echo off
rem MEM : remise à zéro « premier lancement » (docs/launcher.md, « Remise à zéro »).
rem À poser à côté de MEM.exe. Efface ce que MEM a enregistré dans ce dossier :
rem   .storage\  ton profil (choix, journal, compte Nexus)
rem   .tmp\      cache de la fenêtre WebView2, taille et position de la fenêtre
rem   %APPDATA%\MEM.exe  cache du navigateur intégré (WebView2) de MEM
rem   MEM.exe.old, MEM.exe.new, resources.neu.new  restes d'une mise à jour
rem   staging\  archives ouvertes pendant une installation (dossier de travail)
rem Garde installs\ et backups\ : sans eux, MEM ne pourrait plus désinstaller les mods copiés dans le jeu.
rem Ne touche ni au jeu, ni à MEM.exe, ni aux mods téléchargés, ni aux fichiers enregistrés ailleurs.
rem   Reinitialiser-MEM.cmd        demande confirmation
rem   Reinitialiser-MEM.cmd /oui   sans question (pour les scripts)
setlocal
chcp 65001 >nul
title MEM : remise à zéro
set "AUTO="
set "ECHEC="
if /i "%~1"=="/oui" set "AUTO=1"
set "DIR=%~dp0"
set "WV=%APPDATA%\MEM.exe"

echo.
echo  MEM : remise à zéro, comme au premier lancement
echo  ------------------------------------------------
echo  Dossier : %DIR%
echo  Ce fichier efface ce que MEM a enregistré dans ce dossier :
echo    - ton profil MEM (tes choix, ton journal, ta clé Nexus) : .storage
echo    - le cache de la fenêtre, sa taille et sa position : .tmp et %WV%
echo    - les restes d'une mise à jour (MEM.exe.old, MEM.exe.new) et le dossier de travail staging
echo  Il garde installs et backups : ils servent à désinstaller les mods copiés dans le jeu.
echo  Il ne touche pas au jeu, ni à MEM.exe, ni aux mods téléchargés.
echo  Pour garder ton profil : dans MEM, Profil, puis « Exporter », avant de continuer.
echo.

if not exist "%DIR%MEM.exe" (
  echo  MEM.exe n'est pas dans ce dossier. Pose ce fichier à côté de MEM.exe puis relance-le.
  set "ECHEC=1"
  goto fin
)

if not exist "%DIR%.storage" if not exist "%DIR%.tmp" if not exist "%WV%" if not exist "%DIR%MEM.exe.old" if not exist "%DIR%MEM.exe.new" (
  echo  Rien à effacer : MEM n'a encore rien enregistré ici.
  goto fin
)

tasklist /fi "imagename eq MEM.exe" /nh 2>nul | find /i "MEM.exe" >nul
if not errorlevel 1 (
  echo  MEM est ouvert. Ferme MEM puis relance ce fichier.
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
for %%F in (MEM.exe.old MEM.exe.new resources.neu.new) do if exist "%DIR%%%F" del /f /q "%DIR%%%F"
if exist "%DIR%.storage" set "ECHEC=1"
if exist "%DIR%.tmp" set "ECHEC=1"
if defined ECHEC (
  echo  Une partie n'a pas pu être effacée. Ferme MEM et réessaie.
  goto fin
)
echo  C'est fait. Lance MEM.exe : il démarre comme la toute première fois.

:fin
echo.
if not defined AUTO pause
if defined ECHEC exit /b 1
exit /b 0
