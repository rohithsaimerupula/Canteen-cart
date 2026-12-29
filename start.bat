@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    python -m venv .venv
)

call ".venv\Scripts\activate.bat"

python -c "import fastapi, uvicorn, sqlalchemy, pydantic, qrcode, PIL" 2>nul
if errorlevel 1 (
    echo Installing backend dependencies...
    pip install -r backend\requirements.txt
)

echo.
echo Starting Smart Canteen Hub at http://127.0.0.1:8000
echo Admin Console at http://127.0.0.1:8000/admin
echo.
uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload
