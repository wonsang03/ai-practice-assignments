@echo off
REM Created: 2026-12-01
REM 더블 클릭하면 AI 서버를 켜고 휴대폰 시험용 임시 https 주소를 연다(phone_test.py). 끝내려면 창을 닫는다.
setlocal
cd /d "%~dp0"
title BangLog Scan - phone test
chcp 65001 >nul
python phone_test.py
pause
