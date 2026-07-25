# WriteEasy deployment

## What is included

The static frontend is in `style/`. It now includes:

- Child profiles stored separately in the browser
- Per-child practice history
- Per-child progress and accuracy dashboard
- `config.js` for the production Flask API URL

The current profile implementation is local-only. It is useful for a demo or a single device, but it is not a real online account system. To synchronize a child across devices, replace the local-storage functions in `style/app.js` with Supabase Auth and database calls.

## Deploy the frontend to Vercel

1. Push the project to GitHub.
2. In Vercel, select **Add New Project** and import the repository.
3. Set **Root Directory** to `style`.
4. Leave the framework preset as **Other**.
5. Leave the build command empty.
6. Leave the output directory empty.
7. Deploy.

Vercel will serve `style/index.html` as the site homepage because `style` is the project root.

## Deploy the Flask API

Vercel can host Flask as a serverless function, but the current API loads training data at startup and writes test CSV files to disk. A normal Python service is a better first deployment target for this project. Deploy `server.py`, `pipeline.py`, the model/data files, and Python dependencies to a Python hosting provider.

The API must expose:

```text
POST https://your-api-domain.example/predict
```

Then edit `style/config.js`:

```js
window.WRITEEASY_API_URL = 'https://your-api-domain.example';
```

Commit that change and redeploy the Vercel project.

## Important production changes

- Restrict Flask CORS to the Vercel domain instead of allowing every origin.
- Do not store child accounts or sensitive data in browser local storage.
- Move practice history to a database for real accounts and cross-device sync.
- Replace the shared `TESTINGDATA` write path with object storage or remove it.
- Add API authentication and rate limiting before public release.
- Keep model files and training data within the selected host's deployment limits.
