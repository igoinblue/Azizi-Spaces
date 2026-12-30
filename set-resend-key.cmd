@echo off
rem Saves the Resend key to the live site, so it can send email. Double-click to run.
cd /d "%~dp0"
echo Copy your Resend key first. When you see "Enter a secret value", paste it and press Enter.
echo.
call npx.cmd wrangler secret put RESEND_API_KEY
echo.
pause
