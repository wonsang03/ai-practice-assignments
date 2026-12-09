@echo off
chcp 65001 >nul
REM 프로젝트 범위 MCP(.mcp.json)를 쓰는 방법: .env 의 토큰을 환경 변수로 올린 뒤 이 폴더에서 claude 를 연다.
REM .mcp.json 은 ${GITHUB_PAT}, ${CONTEXT7_API_KEY} 처럼 환경 변수를 읽는데, Claude Code는 .env 를 스스로 읽지 않기 때문이다.
REM 값은 화면에 출력하지 않는다. 이 창에서만 쓰이고, 창을 닫으면 사라진다.
REM 사용법: 더블 클릭, 또는 명령 프롬프트에서  start_claude.bat  (뒤에 붙인 인수는 claude 에 그대로 넘긴다. 예: start_claude.bat --continue)
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"

where claude >nul 2>&1
if errorlevel 1 goto no_claude

if not exist ".env" goto no_env
for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
  if not "%%~B"=="" set "%%A=%%~B"
)
echo  .env 를 읽었습니다. 토큰 값은 화면에 표시하지 않습니다.
goto env_done
:no_env
echo  [안내] .env 파일이 없습니다. notion, sequential-thinking, playwright, context7 은 토큰 없이 됩니다.
echo         github 를 쓰려면 .env.example 을 복사해 .env 를 만들고 GITHUB_PAT 를 채우세요.
:env_done

if not defined GITHUB_PAT echo  [안내] GITHUB_PAT 가 비어 있어 github MCP는 연결되지 않습니다.
echo  처음 열면 이 폴더의 .mcp.json 서버를 쓸지 묻습니다. 목록을 확인하고 승인하세요.
echo  노션은 claude 안에서 /mcp 를 입력해 notion 을 고르고 Authenticate 를 누르면 됩니다.
echo.
call claude %*
endlocal
exit /b %errorlevel%

:no_claude
echo  [오류] claude 명령을 찾을 수 없습니다. Claude Code를 먼저 설치하세요: https://code.claude.com/docs/en/setup
pause
exit /b 1
