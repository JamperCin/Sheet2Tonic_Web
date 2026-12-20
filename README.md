# Sheet2Tonic web

The browser uploads scores directly to FastAPI. The static site contains no server or credentials.

## Vercel

1. Import the standalone Sheet2Tonic_Web repository and leave Root Directory at the repository root (`.`). Select Other and leave build overrides off. The included vercel.json runs `node build.mjs` and publishes `dist`.
2. Set `API_ORIGIN` to the actual public backend origin, for example `https://api.example.com`. Omit `/api/v1`. This value is public and is embedded at build time. Redeploy after changing it.
3. Deploy the site. Set `WEB_ORIGINS` on the Render API service to the site's exact origin, for example `https://your-project.vercel.app`. Redeploy the API with the new code and setting. Multiple domains, including specific previews, can be separated with commas. No worker changes are needed.
4. Check the backend's `/api/v1/healthz`, then upload `../sheet2tonic/tests/fixtures/sample.musicxml` from the backend in the deployed site and try PDF export. Check browser network requests for the configured API domain.

## Local preview

Start FastAPI on port 8001 using the sibling sheet2tonic repository README. From this directory with Node 20+ installed, run

```sh
node build.mjs --local
python3 -m http.server 3000 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:3000. Rebuild after editing. The API defaults to allowing localhost and 127.0.0.1 on port 3000 when WEB_ORIGINS is unset.
