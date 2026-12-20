# ParikshaHub assessment preview

Copy render.yaml and render-demo into the repository root, alongside compose.yaml. Commit both to the branch you will deploy. Leave your local Compose stack unchanged.

In the Render dashboard select New → Blueprint, connect the repository and choose the branch. Leave the path as render.yaml. Set DEMO_PASSWORD to a new random 20+ character alphanumeric password in Render only. Confirm all three plans are Free before deploying. Use a fresh, dedicated database. Do not reuse an existing application database.

Wait for the web service log “ParikshaHub demo ready”. Open its HTTPS address in a private window. Use the username demo and the password set in Render. Give credentials privately to evaluators. Check the PDF, results and Board dashboard. An optional smoke test from the repository root requires Node.js 22 or later and a private terminal. Replace the sample URL with your own.

    node render-demo/check.mjs https://your-service.onrender.com

The test echoes your password while typing. Do not run it while sharing your screen.

## Scope

This is a read-only demo with fictional records. The password grants all preview roles and does not implement individual role logins. The UI and API share a single origin. Only approved GET routes are exposed after login. Health is public. The demo scripts seed through the internal API. Simulators listen only on loopback. Workers share one process with reduced concurrency. PostgreSQL stores small files in demo_files instead of LocalStack. An interrupted seed may require a fresh demo database. Never use this setup for actual exams, load testing or sensitive data.

The build adapts copies of the source inside Docker. If entry points change, inspect the build log and update prepare.mjs. The generated changes do not modify the Git checkout. Render Free can suspend idle web processes, lose queue data on restart and expire Postgres at 30 days. Use local Compose for fault testing and write scenarios. Remove the demo resources from Render after review.
