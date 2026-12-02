# Expo Web on Cloudflare Pages

This deploys the Expo Web companion site from `app/`. Android remains the main
product; Cloudflare Pages serves the exported browser build only. The Python
transcription API stays on a separate Python host.

## Build locally

From `app/`:

```powershell
npm ci
npm run export:web
```

Expo writes the static web bundle to `app/dist/`. The app uses Expo Router's
`single` output. Pages serves `index.html` for app routes such as `/explore`
when the output directory has no top-level `404.html`.

## Connect GitHub to Cloudflare Pages

In Cloudflare Dashboard, create a Pages project and connect the private GitHub
repository. Use these build settings:

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Root directory | `app` |
| Framework preset | None |
| Build command | `npm ci && npm run export:web` |
| Build output directory | `dist` |

Enable branch/PR preview deployments. A push to `main` updates the production
site; other branches and pull requests get previews. Cloudflare's Git
integration builds and deploys on pushes to the connected repository.
In Build watch paths, include `app/**` and `profiles/**`. Expo uses shared
instrument profiles from `profiles/`.

## Environment variables

Set these in Cloudflare Pages for both Production and Preview builds:

| Variable | Value |
| --- | --- |
| `NODE_VERSION` | `22.23.4` (Expo SDK 58 needs at least Node 22.13) |
| `EXPO_PUBLIC_MELODIFY_API_BASE` | HTTPS origin of the separately hosted Python API, with no path |
| `EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID` | Google OAuth Web client ID |

`EXPO_PUBLIC_*` values are embedded in browser JavaScript and are public client
configuration. Do not put API tokens, Google client secrets, or server
credentials in these variables. Add the production site's exact origin to
`MELODIFY_CORS_ORIGINS` on the Python API and to the Google OAuth web client's
authorized JavaScript origins. For preview sign-in, add the exact branch preview
origin to both settings too. Use a single branch preview URL for sign-in checks
instead of authorizing a new URL for every preview deployment.

## First-deploy checks

- Confirm `https://<pages-project>.pages.dev` opens the app and direct navigation
  to a route such as `/explore` falls back to the Expo SPA.
- Check that Google sign-in is configured for that origin and the API responds
  over HTTPS with the matching CORS origin.
- Test an anonymous public-library read and, with an authorized account, the
  relevant API actions. The static site build alone does not deploy the API.
- Review the Cloudflare build log after the first push. Later pushes to `main`
  should trigger production deployments automatically.

## References

- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages routing](https://developers.cloudflare.com/pages/configuration/serving-pages/#single-page-application-spa-rendering)
- [Expo web publishing](https://docs.expo.dev/guides/publishing-websites/)
