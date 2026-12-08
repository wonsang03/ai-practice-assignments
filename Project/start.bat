@echo off
chcp 65001 >nul
REM Created: 2026-12-08
REM 방로그 스캔 한 번에 켜기(더블 클릭). 처음이면 server\.venv3d에 필요한 것을 설치하고(약 10 GB, 20~40분),
REM PC 서버를 켜고 휴대폰용 QR 화면을 연다. 두 번째부터는 바로 켜진다. 끝내려면 이 창을 닫는다.
REM echo 문구는 콘솔 글꼴·코드페이지에 따라 깨질 수 있어 영어로 둔다(파이썬이 내는 한국어는 chcp 65001로 보인다).
REM 옵션은 serve.py로 넘긴다: start.bat --no-tunnel (휴대폰 임시 주소 없이 이 PC에서만), --port 5006

setlocal
cd /d "%~dp0"
title BangLog Scan
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set "VPY=server\.venv3d\Scripts\python.exe"

if exist "%VPY%" goto setup

echo [1/3] Looking for Python 3.10 - 3.13 ...
set "BASEPY="
REM 3D 엔진(PyTorch)이 아직 3.14용을 다 내지 않을 수 있어 3.13부터 내려가며 찾는다
for %%V in (3.13 3.12 3.11 3.10) do (
    if not defined BASEPY (
        py -%%V -c "import sys" >nul 2>&1 && set "BASEPY=py -%%V"
    )
)
if not defined BASEPY (
    python -c "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 13) else 1)" >nul 2>&1 && set "BASEPY=python"
)
if not defined BASEPY (
    echo.
    echo [ERROR] Python 3.10 - 3.13 was not found.
    echo         Install Python 3.13 from https://www.python.org/downloads/
    echo         ^(tick "Add python.exe to PATH"^), then double-click start.bat again.
    pause
    exit /b 1
)
echo       using: %BASEPY%
%BASEPY% -m venv server\.venv3d
if errorlevel 1 (
    echo [ERROR] Could not create server\.venv3d
    pause
    exit /b 1
)

:setup
"%VPY%" server\setup_3d.py --check >nul 2>&1
if not errorlevel 1 goto run
echo [2/3] First-time setup: PyTorch, VGGT, SAM2 and model weights ^(about 10 GB^).
echo       This can take 20-40 minutes. If it stops, just run start.bat again - it continues.
"%VPY%" -m pip install --disable-pip-version-check -q --upgrade pip
"%VPY%" server\setup_3d.py
if errorlevel 1 (
    echo.
    echo [ERROR] Setup did not finish. Read the message above, then run start.bat again.
    pause
    exit /b 1
)

:run
echo.
echo [3/3] Starting BangLog Scan: http://127.0.0.1:5005  ^(close this window to stop^)
"%VPY%" server\serve.py %*
if errorlevel 1 pause
endlocal
