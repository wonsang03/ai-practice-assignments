@echo off
REM 더블 클릭하면 로컬 서버(serve.py)를 켜고 브라우저로 "AI 공감 다이어리"를 연다.
REM   run.bat pdf  → "PDF 요약 AI"(index_pdf.html)를 연다.
REM echo 문구는 콘솔 코드페이지 문제로 영어로 둔다. (서버가 출력하는 안내는 한국어)

setlocal
cd /d "%~dp0"
title Study-05 AI Diary / PDF Summary - local server

set "OPEN_PAGE=diary"
if /i "%~1"=="pdf" set "OPEN_PAGE=pdf"

set "PY=python"
where python >nul 2>&1
if errorlevel 1 (
    where py >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Python was not found.
        echo Install Python 3.10 or newer from https://www.python.org/downloads/
        echo and tick "Add python.exe to PATH" on the first screen.
        pause
        exit /b 1
    )
    set "PY=py -3"
)

if not exist ".env" (
    echo [WARN] .env not found. Copy .env.example to .env and paste your BAZE API key.
    echo        The pages will open, but AI analysis stays disabled until the key is set.
    echo.
)

REM 서버는 내 PC(127.0.0.1)에서만 열린다. 이 창을 닫으면 서버도 꺼진다.
%PY% serve.py --open %OPEN_PAGE%
if errorlevel 1 pause

endlocal
