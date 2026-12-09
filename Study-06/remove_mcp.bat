@echo off
chcp 65001 >nul
REM setup_mcp.bat 으로 '로컬 범위'에 등록한 MCP 서버 5개를 지운다.
REM 이 저장소에서는 로컬 범위가 깃 저장소 맨 위 폴더(Study-01) 기준으로 저장되므로,
REM 실습이 끝나면 지워 두어야 다른 폴더에서 claude 를 열 때 서버 5개가 같이 뜨지 않는다.
REM .mcp.json(프로젝트 범위)과 노션 로그인 정보는 건드리지 않는다.
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"

where claude >nul 2>&1
if errorlevel 1 goto no_claude

echo.
echo  로컬 범위 MCP 서버 지우기
echo  ------------------------------------------------------------
for %%S in (notion sequential-thinking context7 playwright github) do call :remove %%S
echo.
echo  끝났습니다. 남은 설정은 claude mcp list 로 확인할 수 있습니다.
goto finish

:remove
call claude mcp remove %1 -s local >nul 2>&1
if errorlevel 1 (
  echo  %1 : 로컬 범위에 없음
) else (
  echo  %1 : 지움
)
exit /b 0

:no_claude
echo  [오류] claude 명령을 찾을 수 없습니다.

:finish
echo.
if /i not "%~1"=="--no-pause" pause
endlocal
exit /b 0
