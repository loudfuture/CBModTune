@echo off
rem CBModTune (anciennement MEM) : remise a zero "premier lancement" (docs/launcher.md, "Remise a zero").
rem
rem Fichier en ASCII seulement, fins de ligne CRLF, sans changer de page de code : cmd.exe le lit pareil sur tous les Windows.
rem Aucun bloc entre parentheses : un chemin comme "Program Files (x86)" fermerait le bloc. Tout passe par goto.
rem
rem Utilisation :
rem   - pose ce fichier a cote de CBModTune.exe (ou d'un ancien MEM.exe) et double-clique dessus ;
rem   - ou glisse CBModTune.exe (ou son dossier) sur ce fichier ;
rem   - Reinitialiser-CBModTune.bat /oui  [chemin]   sans aucune question (ferme CBModTune s'il tourne).
rem
rem Efface la sauvegarde (profil, choix, journal, dossier du jeu, cle Nexus, langue), depuis le 19/12/2026 dans AppData :
rem   %APPDATA%\mem.cyberlauncher1.launcher\   (contient .storage\mem_local.neustorage)
rem Efface (dans le dossier de l'exe) :
rem   .storage\   l'ancienne sauvegarde des versions precedentes (et sa copie mem_local.neustorage.migre)
rem   .tmp\       etat de la fenetre (taille, position)
rem   staging\    dossier de travail d'une installation
rem   CBModTune.exe.WebView2\, MEM.exe.WebView2\   donnees WebView2 (s'il y en a)
rem   CBModTune.exe.old/.new, MEM.exe.old/.new, resources.neu.new   restes d'une mise a jour
rem Efface (dans le profil Windows) : les donnees du navigateur integre (WebView2), un dossier par nom d'exe :
rem   %APPDATA%\CBModTune.exe, %APPDATA%\MEM.exe (et les copies "CBModTune (1).exe"...), les memes sous
rem   %LOCALAPPDATA%, et %LOCALAPPDATA%\mem.cyberlauncher1.launcher s'il existe.
rem Garde installs\ et backups\ (sans eux, CBModTune ne pourrait plus desinstaller les mods copies dans le jeu)
rem et downloads\ (les archives deja telechargees) : ils restent a cote de l'exe. Ne touche jamais au jeu ni a l'exe.

setlocal EnableExtensions DisableDelayedExpansion
title CBModTune : remise a zero
set "AUTO="
set "CIBLE="
set "ECHEC="
set "TROUVE="

:args
if "%~1"=="" goto args_fin
if /i "%~1"=="/oui" goto arg_oui
if /i "%~1"=="/yes" goto arg_oui
set "CIBLE=%~1"
goto arg_suivant
:arg_oui
set "AUTO=1"
:arg_suivant
shift
goto args
:args_fin

echo.
echo  CBModTune : remise a zero, comme au premier lancement
echo  -----------------------------------------------------

rem Dossier de CBModTune : celui du fichier glisse, ou le dossier glisse, sinon celui de ce .bat.
if not defined CIBLE goto dir_bat
if exist "%CIBLE%\" goto dir_dossier
if not exist "%CIBLE%" goto cible_absente
for %%I in ("%CIBLE%") do set "DIR=%%~dpI"
goto dir_ok
:dir_dossier
for %%I in ("%CIBLE%\.") do set "DIR=%%~fI\"
goto dir_ok
:dir_bat
set "DIR=%~dp0"
:dir_ok
if "%DIR:~-2%"=="\\" set "DIR=%DIR:~0,-1%"

set "EXE="
if exist "%DIR%MEM.exe" set "EXE=MEM.exe"
for %%F in ("%DIR%MEM (*).exe") do set "EXE=%%~nxF"
for %%F in ("%DIR%CBModTune (*).exe") do set "EXE=%%~nxF"
if exist "%DIR%CBModTune.exe" set "EXE=CBModTune.exe"
echo  Dossier : "%DIR%"
if not defined EXE goto pas_d_exe
echo  Trouve  : "%EXE%"
echo.

rem CBModTune ouvert ? (un nom d'image commence chaque ligne de tasklist)
call :ouvert
if not defined OUVERT goto pas_ouvert
echo  CBModTune est ouvert : il faut le fermer avant d'effacer.
if defined AUTO goto fermer
choice /c ON /n /m " Le fermer maintenant ? O = oui, N = non : "
if errorlevel 2 goto refus_fermer
:fermer
echo  Fermeture de CBModTune...
taskkill /f /t /im CBModTune.exe >nul 2>&1
taskkill /f /t /im MEM.exe >nul 2>&1
taskkill /f /t /fi "imagename eq CBModTune*" >nul 2>&1
taskkill /f /t /fi "imagename eq MEM (*" >nul 2>&1
rem ping plutot que timeout : timeout echoue quand l'entree est redirigee.
ping -n 3 127.0.0.1 >nul
call :ouvert
if defined OUVERT goto toujours_ouvert
echo  CBModTune est ferme.
echo.
:pas_ouvert

echo  Ce fichier va effacer ce que CBModTune a enregistre :
echo    - la sauvegarde (profil, choix, dossier du jeu, cle Nexus, langue) :
echo      "%APPDATA%\mem.cyberlauncher1.launcher" et l'ancienne, .storage a cote de l'exe
echo    - l'etat de la fenetre et les donnees du navigateur integre (WebView2)
echo    - les restes d'une mise a jour et le dossier de travail staging
echo  Il garde installs et backups (pour desinstaller les mods copies dans le jeu)
echo  et downloads (les archives deja telechargees). Il ne touche pas au jeu.
echo  Pour garder ton profil : dans CBModTune, Profil, "Enregistrer dans un fichier", avant de continuer.
echo.
if defined AUTO goto effacer
choice /c ON /n /m " Tout effacer ? O = oui, N = non : "
if errorlevel 2 goto refus_effacer

:effacer
echo.
echo  La sauvegarde (AppData) :
if not defined APPDATA echo    APPDATA n'est pas defini : rien a chercher la.
if defined APPDATA call :dossier "%APPDATA%\mem.cyberlauncher1.launcher"
echo  Dans le dossier de CBModTune :
call :dossier "%DIR%.storage"
call :dossier "%DIR%.tmp"
call :dossier "%DIR%staging"
call :dossier "%DIR%CBModTune.exe.WebView2"
call :dossier "%DIR%MEM.exe.WebView2"
call :fichier "%DIR%CBModTune.exe.old"
call :fichier "%DIR%CBModTune.exe.new"
call :fichier "%DIR%MEM.exe.old"
call :fichier "%DIR%MEM.exe.new"
call :fichier "%DIR%resources.neu.new"
for %%F in ("%DIR%CBModTune (*).exe.old" "%DIR%MEM (*).exe.old") do call :fichier "%%~fF"
echo  Donnees du navigateur integre (WebView2) :
if not defined APPDATA echo    APPDATA n'est pas defini : rien a chercher la.
if defined APPDATA call :dossier "%APPDATA%\CBModTune.exe"
if defined APPDATA call :dossier "%APPDATA%\MEM.exe"
if defined APPDATA for /d %%D in ("%APPDATA%\CBModTune (*).exe" "%APPDATA%\MEM (*).exe") do call :dossier "%%~fD"
if not defined LOCALAPPDATA echo    LOCALAPPDATA n'est pas defini : rien a chercher la.
if defined LOCALAPPDATA call :dossier "%LOCALAPPDATA%\CBModTune.exe"
if defined LOCALAPPDATA call :dossier "%LOCALAPPDATA%\MEM.exe"
if defined LOCALAPPDATA call :dossier "%LOCALAPPDATA%\mem.cyberlauncher1.launcher"
if defined LOCALAPPDATA for /d %%D in ("%LOCALAPPDATA%\CBModTune (*).exe" "%LOCALAPPDATA%\MEM (*).exe") do call :dossier "%%~fD"
echo  Gardes :
call :garde "%DIR%installs"
call :garde "%DIR%backups"
call :garde "%DIR%downloads"
echo.

rem Verification : la sauvegarde ne doit plus exister, ni dans AppData, ni a cote de l'exe.
set "RESTE="
if defined APPDATA if exist "%APPDATA%\mem.cyberlauncher1.launcher\.storage\" set "RESTE=%APPDATA%\mem.cyberlauncher1.launcher\.storage"
if exist "%DIR%.storage\" set "RESTE=%DIR%.storage"
if defined RESTE goto echec_storage
if defined ECHEC goto echec_partiel
if not defined TROUVE goto rien
echo  RESULTAT : c'est fait. La sauvegarde n'existe plus.
echo  Lance "%EXE%" : il demarre comme la toute premiere fois
echo  (nouveau profil, pas de dossier du jeu, pas de cle Nexus, en anglais).
goto fin

:rien
echo  RESULTAT : rien a effacer, CBModTune n'avait rien enregistre ici.
echo  Si ton profil revient quand meme, ce n'est pas ce CBModTune-la qui est lance :
echo  dans CBModTune, onglet Profil, la ligne "Sauvegarde" donne le chemin exact.
echo  Ou utilise le bouton "Tout reinitialiser" de cet onglet.
goto fin

:echec_storage
echo  RESULTAT : ECHEC, la sauvegarde est encore la :
echo    "%RESTE%"
echo  Ferme CBModTune (et le Gestionnaire des taches s'il le montre encore), puis relance ce fichier.
echo  Ou, dans CBModTune : onglet Profil, bouton "Tout reinitialiser".
set "ECHEC=1"
goto fin

:echec_partiel
echo  RESULTAT : la sauvegarde est effacee, mais certains dossiers n'ont pas pu l'etre (ECHEC plus haut).
echo  CBModTune repartira bien de zero ; ferme ce qui les utilise puis relance ce fichier pour finir.
goto fin

:cible_absente
echo  Introuvable : "%CIBLE%"
echo  Glisse CBModTune.exe (ou son dossier) sur ce fichier, ou pose ce fichier a cote de CBModTune.exe.
set "ECHEC=1"
goto fin

:pas_d_exe
echo.
echo  ECHEC : CBModTune.exe (ou MEM.exe) n'est pas dans ce dossier. Rien n'a ete efface.
echo  Pose ce fichier a cote de CBModTune.exe, ou glisse CBModTune.exe sur ce fichier.
echo  Le dossier exact est affiche dans CBModTune, onglet Profil, ligne "Sauvegarde".
set "ECHEC=1"
goto fin

:refus_fermer
echo  CBModTune reste ouvert. Rien n'a ete efface.
set "ECHEC=1"
goto fin

:toujours_ouvert
echo  ECHEC : CBModTune n'a pas pu etre ferme. Ferme-le toi-meme puis relance ce fichier. Rien n'a ete efface.
set "ECHEC=1"
goto fin

:refus_effacer
echo  Rien n'a ete efface.
goto fin

:fin
echo.
if not defined AUTO pause
if defined ECHEC exit /b 1
exit /b 0

rem ---------------------------------------------------------------- sous-routines
rem Chaque chemin s'affiche entre guillemets (un & ou une parenthese dans un chemin ne casse rien).

:ouvert
set "OUVERT="
tasklist /nh 2>nul | findstr /b /i /l /c:"CBModTune" /c:"MEM.exe" /c:"MEM (" >nul 2>&1
if not errorlevel 1 set "OUVERT=1"
goto :eof

:dossier
if not exist "%~1\" goto dossier_absent
rmdir /s /q "%~1" >nul 2>&1
if exist "%~1\" goto dossier_echec
echo    efface : "%~1"
set "TROUVE=1"
goto :eof
:dossier_absent
echo    absent : "%~1"
goto :eof
:dossier_echec
echo    ECHEC  : "%~1" - fichier ouvert ou droits insuffisants
set "ECHEC=1"
set "TROUVE=1"
goto :eof

:fichier
if not exist "%~1" goto fichier_absent
del /f /q /a "%~1" >nul 2>&1
if exist "%~1" goto fichier_echec
echo    efface : "%~1"
set "TROUVE=1"
goto :eof
:fichier_absent
echo    absent : "%~1"
goto :eof
:fichier_echec
echo    ECHEC  : "%~1" - fichier ouvert ou droits insuffisants
set "ECHEC=1"
set "TROUVE=1"
goto :eof

:garde
if not exist "%~1\" goto garde_absent
echo    garde  : "%~1"
goto :eof
:garde_absent
echo    absent : "%~1"
goto :eof
