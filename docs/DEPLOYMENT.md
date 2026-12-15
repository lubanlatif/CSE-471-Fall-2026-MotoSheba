# MotoSheba — Deployment Guide (Vercel + FastAPI + MongoDB Atlas + Resend)

## Target Production Architecture

```text
                  motosheba.com
                        |
                 Reverse Proxy / Vercel Rewrites
                        |
              +---------+---------+
              |                   |
           Frontend              /api/*
              |                   |
            Astro               FastAPI (Uvicorn)
              |                   |
            Vercel          Python Hosting (Render / Railway / Fly.io / VPS)
                                  |
                            MongoDB Atlas (existing `motosheba` DB)
```

Using same-origin `/api/*` rewrites on Vercel keeps the HttpOnly `ms_token` cookie first-party and avoids cross-site cookie restrictions.

---

## 1. Deploy the FastAPI Backend

1. Choose a persistent Python host (Railway, Render, Fly.io, AWS ECS, or a Docker VPS) and point it to `backend/Dockerfile` (or `backend/` with start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`).
2. Configure **all production environment variables** from `.env.example`:
   - `MONGODB_URI` (existing MongoDB Atlas URI — allow backend host IP in Atlas Network Access)
   - `MONGODB_DB=motosheba`
   - `JWT_SECRET` (MUST match the existing production JWT secret so existing user sessions stay valid)
   - `APP_URL=https://www.motosheba.com`
   - `ENVIRONMENT=production`
   - `CORS_ORIGINS=https://www.motosheba.com,https://motosheba.com`
   - `RESEND_API_KEY` and `RESEND_FROM_EMAIL=MotoSheba <no-reply@motosheba.com>` (verify domain DNS records in Resend dashboard)
   - `RESEND_WEBHOOK_SECRET` (optional, if configuring Resend delivery/bounce webhooks to `/api/notifications/webhooks/resend`)
   - `BULKBDSMS_API_KEY` and `BULKBDSMS_SENDER_ID`
   - `PAYSTATION_ENV=live` (or `sandbox` for staging), `PAYSTATION_BASE_URL`, `PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`, `PAYSTATION_PAY_WITH_CHARGE=0`
   - `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID=primary`
   - `GOOGLE_MAPS_API_KEY`
   - `GOOGLE_VISION_API_KEY` (optional, for server-side odometer OCR)
3. Verify the deployed backend:
   - `GET https://<your-fastapi-host>/health` → `200 OK` with `{"ok": true, "database": "motosheba"}`
   - `GET https://<your-fastapi-host>/docs` → Swagger OpenAPI UI

---

## 2. Deploy the Astro Frontend on Vercel

1. Set the Vercel project **Root Directory** to `frontend`.
2. In `frontend/vercel.json`, add a rewrite rule forwarding `/api/:path*` to your deployed FastAPI origin:
   ```json
   "rewrites": [
     {
       "source": "/api/:path*",
       "destination": "https://<your-fastapi-host>/api/:path*"
     }
   ]
   ```
2. Keep `buildCommand: "npm run build"` and `outputDirectory: "dist"`.
3. Deploy to Vercel (`vercel --prod` or Git integration).
4. Because `/api/*` is proxied through `motosheba.com`, `public/js/api.js` continues using `fetch('/api/...')` with `credentials: 'same-origin'` and zero frontend code changes.

---

## 3. Production Verification Checklist

- [ ] `GET https://www.motosheba.com/api/health` returns `200 OK` from `motosheba-fastapi`
- [ ] Existing user login (`POST /api/auth/login`) sets `ms_token` with `HttpOnly; Secure; SameSite=Lax`
- [ ] `GET /api/auth/me` returns existing user & profile
- [ ] Appointment booking creates MongoDB record, syncs Google Calendar, creates Workshop RepairOrder, and sends Resend email + BulkBDSMS SMS
- [ ] PayStation checkout verifies server-side and settles linked invoice/deposit idempotently
- [ ] No secrets appear in frontend bundles or server logs
