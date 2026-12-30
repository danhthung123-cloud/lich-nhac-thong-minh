@echo off
cd /d "%~dp0"
python app.py
if errorlevel 1 (
    echo.
    echo Khong the khoi chay ung dung. Hay kiem tra Python da duoc cai dat chua.
    pause
)
