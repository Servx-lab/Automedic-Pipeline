# AutoMedic Pipeline

> [!IMPORTANT]
> **Two-Tier Documentation Strategy:** 
> - **Tier 1 (Macro):** For overarching system architecture, environment registries, and deep-dive Master Guides, visit the [servx-docs](../servx-docs) repository.
> - **Tier 2 (Micro):** For granular feature explanations, local API specs, and component-level information, browse the local `docs/` directory.

ServX AutoMedic — Live deployment error monitoring & auto-remediation service.

## Architecture

This is a standalone Express microservice that:
1. Polls Vercel and Render APIs every 30s for deployment status changes
2. When a deployment fails, fetches build + runtime logs
3. Reads the log with rules (`src/services/diagnose.js`) and names the cause, file and line. T1: a setting or package fixes it. T2: it needs a look at the code
4. Hides passwords and tokens, and saves the incident in the Supabase table `incidents`
5. Streams real-time alerts to frontend via SSE
6. Sends T2 failures, with the commit that failed, to the Exposure Analysis service
7. Ends an incident when a later deployment works

## Where this runs

The pipeline that ServX users see runs inside the ServX API (`apps/api/src/domains/automedic`), because that server is always awake. This service does the same work for Vercel and Render accounts on its own server, and stores it in the same rows, so both can run at the same time. It is not deployed at the moment: a second always-awake server needs a paid plan at Render.

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Health check |
| GET | `/api/logs/vercel` | Fetch Vercel projects/deployments/logs |
| GET | `/api/logs/render` | Fetch Render services/deploys/logs |
| GET | `/api/incidents/latest` | Get latest incident for user |
| PATCH | `/api/incidents/:id/status` | Update incident status |
| GET | `/api/automedic/stream` | SSE stream for real-time alerts |
| POST | `/api/escalate` | Manually escalate incident to Exposure |

## Environment Variables

See `.env.example` for all required env vars. `ENCRYPTION_KEY` must be the same as in the ServX API, and `SERVICE_AUTH_TOKEN` the same in all three services.

## Tests

`npm test`. The logs in `test/failures` are of real failures.

## Deployment (Render)

1. Connect this repo to Render
2. Create a Web Service
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Add all env vars from `.env.example`
6. Deploy
