@echo off
chcp 65001 >nul
REM Study-06 MCP 서버 5개를 '로컬 범위'(-s local)로 등록한다. 15강·16강의 claude mcp add 방식 그대로.
REM 로컬 범위 = 이 프로젝트에서 나만 쓰는 설정. 사용자 폴더의 ~/.claude.json 안에 저장된다(저장소에 안 올라감).
REM 주의: 이 폴더는 깃 저장소(Study-01) 안에 있어서, 로컬 범위는 저장소 맨 위 폴더 기준으로 저장된다
REM       (Claude Code 2.1.321에서 확인). 저장소의 다른 폴더에서 claude 를 열어도 서버가 같이 뜨므로
REM       실습이 끝나면 remove_mcp.bat 으로 지운다. Study-06 에서만 쓰려면 start_claude.bat(.mcp.json) 방식을 쓴다.
REM 토큰(GITHUB_PAT, CONTEXT7_API_KEY)은 .env 에서 읽고 화면에 출력하지 않는다.
REM 다시 실행해도 된다: 같은 이름이 있으면 지우고 새로 등록한다(토큰을 바꿨을 때 다시 실행).
REM 옵션: --no-list (마지막 claude mcp list 생략)  --no-pause (끝나고 기다리지 않음)
REM 주의: claude 가 npm 설치본(claude.cmd)이어도 돌아오도록 항상 call claude 로 부른다.
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"

set "DO_LIST=1"
set "DO_PAUSE=1"
:args
if "%~1"=="" goto args_done
if /i "%~1"=="--no-list" set "DO_LIST="
if /i "%~1"=="--no-pause" set "DO_PAUSE="
shift
goto args
:args_done

set "ERRFILE=%TEMP%\study06_mcp_err.txt"
set "FAILS=0"

echo.
echo  Study-06 MCP 서버 등록 (로컬 범위: 이 폴더에서 나만 사용)
echo  ------------------------------------------------------------

where claude >nul 2>&1
if errorlevel 1 goto no_claude
where npx >nul 2>&1
if errorlevel 1 goto no_npx

REM ---- .env 읽기: KEY=값 형식, # 로 시작하는 줄은 주석. 값은 화면에 쓰지 않는다 ----
set "GITHUB_PAT="
set "CONTEXT7_API_KEY="
if not exist ".env" goto no_env
for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
  if /i "%%A"=="GITHUB_PAT" set "GITHUB_PAT=%%~B"
  if /i "%%A"=="CONTEXT7_API_KEY" set "CONTEXT7_API_KEY=%%~B"
)
echo  .env 를 읽었습니다. 토큰 값은 화면에 표시하지 않습니다.
goto env_done
:no_env
echo  [안내] .env 파일이 없어 토큰 없이 진행합니다.
echo         .env.example 을 복사해 .env 로 이름을 바꾸고 값을 채운 뒤 다시 실행하세요.
:env_done
echo.

REM ---- 1. 노션: 원격 HTTP, 노션 계정 OAuth ----
echo  [1/5] notion  - 원격(HTTP), 인증은 Claude Code 안에서 /mcp 로 노션 로그인
call claude mcp remove notion -s local >nul 2>&1
call claude mcp add --transport http notion https://mcp.notion.com/mcp -s local >nul 2>"%ERRFILE%"
call :result %errorlevel%

REM ---- 2. Sequential Thinking: 로컬 stdio. Windows는 npx 앞에 cmd /c ----
echo  [2/5] sequential-thinking  - 로컬(npx), 인증 없음
call claude mcp remove sequential-thinking -s local >nul 2>&1
call claude mcp add sequential-thinking -s local -- cmd /c npx -y @modelcontextprotocol/server-sequential-thinking@latest >nul 2>"%ERRFILE%"
call :result %errorlevel%

REM ---- 3. Context7: 원격 HTTP. API 키는 선택, 없으면 낮은 호출 한도로 동작 ----
call claude mcp remove context7 -s local >nul 2>&1
if not defined CONTEXT7_API_KEY goto context7_nokey
echo  [3/5] context7  - 원격(HTTP), .env 의 CONTEXT7_API_KEY 사용
call claude mcp add --transport http context7 https://mcp.context7.com/mcp -s local --header "Authorization: Bearer %CONTEXT7_API_KEY%" >nul 2>"%ERRFILE%"
call :result %errorlevel%
goto context7_done
:context7_nokey
echo  [3/5] context7  - 원격(HTTP), API 키 없이 등록. 키를 받으면 .env 에 넣고 다시 실행
call claude mcp add --transport http context7 https://mcp.context7.com/mcp -s local >nul 2>"%ERRFILE%"
call :result %errorlevel%
:context7_done

REM ---- 4. Playwright: 로컬 stdio. 강의 명령 claude mcp add playwright npx @playwright/mcp@latest ----
echo  [4/5] playwright  - 로컬(npx), 브라우저 자동 조작
call claude mcp remove playwright -s local >nul 2>&1
call claude mcp add playwright -s local -- cmd /c npx -y @playwright/mcp@latest >nul 2>"%ERRFILE%"
call :result %errorlevel%

REM ---- 5. GitHub: 원격 HTTP, PAT 를 Authorization 헤더로 ----
if not defined GITHUB_PAT goto github_skip
echo  [5/5] github  - 원격(HTTP), .env 의 GITHUB_PAT 사용
call claude mcp remove github -s local >nul 2>&1
call claude mcp add --transport http github https://api.githubcopilot.com/mcp/ -s local -H "Authorization: Bearer %GITHUB_PAT%" >nul 2>"%ERRFILE%"
call :result %errorlevel%
goto github_done
:github_skip
echo  [5/5] github  - 건너뜀: .env 에 GITHUB_PAT 가 없습니다. 토큰을 넣고 다시 실행하세요.
:github_done

if exist "%ERRFILE%" del "%ERRFILE%" >nul 2>&1
echo.
if "%FAILS%"=="0" echo  등록을 마쳤습니다.
if not "%FAILS%"=="0" echo  [주의] %FAILS%개 서버 등록에 실패했습니다. 위 메시지를 확인하세요.
echo  다음 단계: 이 폴더에서 claude 를 실행하고 /mcp 를 입력해 notion 을 Authenticate 하세요.
echo  참고: claude mcp get github 은 토큰을 화면에 그대로 보여 주니 화면 녹화 중에는 쓰지 마세요.
echo  참고: 로컬 범위는 이 깃 저장소 전체에 적용됩니다. 실습이 끝나면 remove_mcp.bat 으로 지우세요.

if not defined DO_LIST goto finish
echo.
echo  ---- claude mcp list : 연결 상태 확인, 30초쯤 걸릴 수 있음 ----
call claude mcp list
goto finish

:no_claude
echo  [오류] claude 명령을 찾을 수 없습니다. Claude Code를 먼저 설치하세요.
echo         https://code.claude.com/docs/en/setup
goto finish

:no_npx
echo  [오류] npx 명령을 찾을 수 없습니다. Node.js 20 이상을 설치하세요: https://nodejs.org
goto finish

:finish
echo.
if defined DO_PAUSE pause
endlocal
exit /b 0

REM ---- 결과 출력. 오류 메시지 중 토큰이 들어 있을 수 있는 줄은 빼고 보여 준다 ----
:result
if "%~1"=="0" goto result_ok
echo        [실패] 아래 메시지를 확인하세요.
if exist "%ERRFILE%" findstr /v /i "bearer authorization ghp_ github_pat_ ctx7sk" "%ERRFILE%"
set /a FAILS+=1
exit /b 0
:result_ok
echo        등록됨
exit /b 0
