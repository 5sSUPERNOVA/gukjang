@echo off
chcp 65001 >nul
rem 한국거래소에서 받은 파일을 data_in\krx 에 넣고 이 파일을 두 번 누르면 store\krx 로 옮겨져요.
rem 파이썬이 필요해요 (python.org 에서 설치할 때 "Add python.exe to PATH"에 체크).
cd /d "%~dp0\.."
python tools\krx_import.py %*
echo.
echo 끝났어요. 이제 store 폴더를 깃허브(비공개 저장소)에 올리면 돼요.
pause
