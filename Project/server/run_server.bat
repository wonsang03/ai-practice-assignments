@echo off
REM Created: 2026-11-27
REM 이 파일을 더블 클릭하면 방로그 스캔 AI 서버(http://127.0.0.1:5005)를 띄운다.
REM echo 문구는 콘솔 코드페이지 문제로 영어로 둔다.

setlocal
cd /d "%~dp0"
title BangLog Scan - AI server

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python was not found.
    echo Install Python 3.10 or newer and tick "Add python.exe to PATH".
    pause
    exit /b 1
)

python -c "import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ['flask', 'torch', 'torchvision', 'scipy', 'sklearn', 'shapely', 'PIL', 'requests', 'dotenv']))" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Some packages are missing. Run:
    echo         pip install -r requirements.txt
    pause
    exit /b 1
)

if not exist "models\resnet50_rnn__zind.pth" (
    echo [WARN] Model weights not found. Room corner detection stays disabled until you run:
    echo        python download_weights.py
    echo.
)

if not exist ".env" (
    echo [WARN] .env not found. Copy .env.example to .env and paste your BAZE API key.
    echo        The server will start, but furniture detection stays disabled.
    echo.
)

echo Starting the server on http://127.0.0.1:5005  - press Ctrl+C to stop it.
REM 내 BAZE 키를 쓰므로 같은 네트워크의 다른 사람이 접속하지 못하게 내 PC(127.0.0.1)에서만 연다.
python app.py --host 127.0.0.1 --port 5005
if errorlevel 1 pause

endlocal
