@echo off
cd /d "%~dp0.."
if not exist "data\internet_data.xlsx" (
  echo Put your Excel file at: data\internet_data.xlsx
  exit /b 1
)
python scripts\xlsx-internet-inventory-to-csv.py data\internet_data.xlsx data\internet_data_FULL_linkdesk_import.csv
echo.
echo Done. Import in LinkDesk: Link inventory - Import CSV - pick:
echo   data\internet_data_FULL_linkdesk_import.csv
pause