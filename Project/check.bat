@echo off
chcp 65001 >nul
REM Created: 2026-12-08
REM 설치 확인(더블 클릭): 휴대폰·방 사진 없이 이 PC에서 사진 여러 장 3D가 제대로 도는지 한 번에 본다.
REM 설치 표시 → PyTorch·그래픽카드 → VGGT·SAM2 → 가중치 → PC 서버(꺼져 있으면 잠깐 켬) → 예시 사진 14장 처리 → 정답과 비교 → 통과/실패.
REM 내용은 server\selftest.py가 한다. 설치 자리를 찾는 규칙은 start.bat과 같다.
REM 옵션: check.bat --port 5006 (서버를 다른 포트로 켰을 때)

setlocal
cd /d "%~dp0"
title BangLog Scan - check
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

set "VDIR=server\.venv3d"
if exist "%VDIR%\Scripts\python.exe" goto found
set "VDIR=%LOCALAPPDATA%\BangLogScan\venv3d"
if defined BANGLOG_VENV set "VDIR=%BANGLOG_VENV%"
if exist "%VDIR%\Scripts\python.exe" goto found
echo.
echo  [FAIL] BangLog Scan is not installed on this PC yet.
echo         Run start.bat first. The first run installs everything
echo         ^(about 10 GB, 20-40 min^). Then run check.bat again.
echo.
pause
exit /b 1

:found
"%VDIR%\Scripts\python.exe" server\selftest.py %*
set "RC=%errorlevel%"
echo.
if "%RC%"=="0" (echo  == PASS ==) else (echo  == FAIL == see the lines above)
echo.
pause
endlocal & exit /b %RC%
