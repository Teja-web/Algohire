# ParikshaHub

Local exam operations prototype for the fictional Saptagiri State Recruitment Board.

## Run

From the repository root with Docker Desktop running, use `docker compose up --build -d`. Open http://localhost:5173 after `docker compose logs demo` shows the first run has finished. API runs on http://localhost:3000. The demo populates a fresh database only. Set DEMO_SEED=off for a blank exam with one eligible candidate.

Choose Candidate 1 to download a PDF and inspect results. Board shows card counts and worker queues. Finance, Reviewer and Department 1 show payment totals, objections and released revisions respectively. API clients set the x-demo-user header to candidate-1, board, finance, reviewer or department-1. These are freely selectable fictional identities. Keep this stack local.

## Reproduce the checks

Run `.\scripts\verify.cmd` from Windows. The script starts its own Compose project with random ports, runs the fixed 20-person fixture, stops scoring for load tests, runs the 900,000-person allocation benchmark and removes its temporary containers and volumes. The fixture tests scenarios 1, 2, 4, 3, 5, 7, 15, 10, 11, 13 and 18 in sequence. It kills a card worker during generation and a scoring worker during re-scoring. The benchmark checks the allocation algorithm twice in memory. See the [coverage table](docs/solution.md) for differences from the full brief.

| Task on the running local demo | Command |
| --- | --- |
| Unit tests | `docker compose exec app npm test` |
| Backend type check | `docker compose exec app npm run check` |
| Allocation benchmark | `docker compose exec -e NODE_OPTIONS=--max-old-space-size=2048 app npm run benchmark:allocation` |
| Load after demo completion | `docker compose exec app npm run load` |
| Scale cards and scores | `docker compose up -d --scale card=3 --scale score=2` |
| Recent logs | `docker compose logs --tail 30 app worker card score` |
| Stop | `docker compose stop` |

## Assessment material

[Solution and limitations](docs/solution.md) · [API](docs/openapi.yaml) · [Events](docs/events.md) · [Operations](docs/operations.md) ? [Recording plan](docs/walkthrough.md)

Public deployment and walkthrough video remain outstanding. The URL above works on the Docker host only.
