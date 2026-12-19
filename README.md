# ParikshaHub

Exam operations prototype for the fictional Saptagiri State Recruitment Board. See [solution](docs/solution.md) for scope and limitations.

## Start

Start Docker Desktop, then run `docker compose up --build -d`. Open http://localhost:5173. API: http://localhost:3000. Local S3 endpoint: http://localhost:4566. Demo identities are fictional.

## Verify

Run `docker compose run --rm app npm test`, `docker compose run --rm app npm run scenario -- payment`, `docker compose run --rm app npm run scenario -- allocation`, `docker compose run --rm app npm run benchmark:allocation`, and `docker compose run --rm app npm run load`. The live scenario runner currently supports payment and allocation only. Scale workers with `docker compose up --scale worker=3 -d`.

Demo login uses `x-demo-user`: `candidate-1`, `board`, `finance`, `reviewer`, or `department-1`. This header is for local development only. Public URL and video are pending deployment and recording.
