@echo off
setlocal
cd /d "%~dp0.."
set COMPOSE_PROJECT_NAME=phcheck%RANDOM%%RANDOM%%RANDOM%
set API_PORT=0
set WEB_PORT=0
set S3_PORT=0
set DEMO_SEED=off
set DROP_PERCENT=100
set CRASH_AFTER=10
set SCORE_CRASH_AFTER=10
docker compose up --build -d || goto failed
docker compose exec -T app npm run check || goto failed
docker compose exec -T app npm test || goto failed
docker compose exec -T -e ISOLATED=yes app npx --no-install tsx scripts/assessment.ts || goto failed
docker compose stop score || goto failed
docker compose exec -T app npm run load || goto failed
docker compose exec -T -e CONCURRENCY=100 -e REQUESTS=2000 app npm run load || goto failed
docker compose exec -T -e NODE_OPTIONS=--max-old-space-size=2048 app npm run benchmark:allocation || goto failed
docker compose down --volumes
exit /b %errorlevel%
:failed
docker compose down --volumes
exit /b 1
