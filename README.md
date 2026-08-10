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
3. Classifies errors using regex (T1 = auto-fixable, T2 = escalate)
4. Saves incidents to Supabase `incidents` table
5. Streams real-time alerts to frontend via SSE
6. Forwards T2 errors to the Exposure Analysis service for codebase investigation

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

See `.env.example` for all required env vars.

## Deployment (Render)

1. Connect this repo to Render
2. Create a Web Service
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Add all env vars from `.env.example`
6. Deploy
