@echo off
cd /d "%~dp0.."
docker compose up -d --build
echo.
echo LinkDesk: http://localhost:3015
echo If the page does not load: docker compose down ^&^& docker compose up -d --build
pause