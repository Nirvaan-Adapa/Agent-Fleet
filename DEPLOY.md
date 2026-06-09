# Deploying the Agent Fleet

Two pieces: the **backend API** (Node/Express) and the **frontend** (static Vite build).

## 1. Backend → Render (free tier)

1. Push this project to a GitHub repo.
2. In Render: **New + → Blueprint**, select the repo. It reads `render.yaml`.
3. Set the secret **`ANTHROPIC_API_KEY`** in the Render dashboard (it's marked `sync: false`).
4. Deploy. You'll get a URL like `https://agent-fleet-api.onrender.com`.

(Or use the `Dockerfile`: **New + → Web Service → Docker**.)

> Note: free instances sleep when idle and lose in-memory sessions on restart —
> but workspaces, memory, and transcripts persist on disk, and the frontend keeps
> the visible chat in localStorage. For always-on, use a paid instance or add a disk.

## 2. Frontend → Vercel (or Netlify)

1. In Vercel: **Add New → Project**, import the repo.
2. Set **Root Directory** to `web`.
3. Build command `npm run build`, output dir `dist` (Vite defaults).
4. Add an env var **`VITE_API_BASE`** = `https://<your-render-url>/api`.
5. Deploy. The frontend will call your live backend.

## 3. Costs / safety

- The backend uses *your* `ANTHROPIC_API_KEY` for users who don't bring their own.
  The **`SPEND_CAP_USD`** env (default `$5`) stops spending past that.
- Users can paste their own key in the UI (**BYOK**) — those requests bill them, not you.
- Also set a hard **billing limit** at console.anthropic.com → Billing → Limits.

## Local production preview

```bash
# backend
npm run serve
# frontend (built + previewed)
cd web && npm run build && npm run preview
```
