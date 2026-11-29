# RetailIQ — Frontend Foundation (Module 0.4)

## Scope

React/TypeScript SPA, Vite, Tailwind CSS v4, semantic tokens, responsive sidebar and native modal navigation, router, theme persistence, API status query and error recovery. Business routes are explicit placeholders. No authentication, real analytics, tenant switching or ML predictions are implemented. The workspace label is local UI text, not an authenticated organization.

## Design system

The custom Button and Card use native elements and shadcn-compatible CSS variables. `components.json` and `cn()` prepare future shadcn component installation; the official CLI-generated component library and Radix primitives have not been installed in this module. Light/dark/system themes share semantic tokens. Typography uses the installed Inter or Geist font if available, then the operating-system font. No remote fonts or image dependencies are required. The primary accent, surfaces, spacing and responsive layout are centralized in `src/styles.css`. Keyboard focus, skip navigation, reduced-motion and native dialog behavior are provided; formal WCAG compliance has not been audited.

## Development

Use Node 22.12+ within the 22 series, or Node 24 LTS. From `apps/web`, run `npm install`, `npm run test:core`, `npm test`, and `npm run build`. Commit the generated package-lock.json; use `npm ci` for subsequent reproducible installations. Version ranges in package.json are not a lockfile. Run `npm audit` and review findings before release; never blindly run `npm audit fix --force`.

Vite uses the repository root as its env directory. The only client configuration in this module is `VITE_API_BASE_URL=http://localhost:8001/api/v1` from the root `.env`. VITE_ variables are public browser data: never put secrets there. The dev server binds to localhost:5174 with strict port checking; open exactly http://localhost:5174 to match backend CORS.

Run the API from `apps/api` with `.venv/Scripts/python.exe -m retailiq_api` on Windows. Start the web with `npm run dev` in a separate terminal. The frontend checks `GET /api/v1/status` using TanStack Query, an abortable five-second timeout, no automatic retry and 30-second polling while the page is visible. The displayed Connected state means the status endpoint responded correctly, not that all future dependencies are healthy. Errors expose a safe message and request ID when available. A retry button supports recovery. Query caching deduplicates in-flight calls sharing the same key; this does not establish server scalability.

## Verification

- `npm run test:core`: 12 Node tests; executed successfully during package preparation on Node 22.16.
- `npm test`: six React integration tests; must be run after installing dependencies.
- `npm run build`: strict TypeScript type checking and production bundling; must be run after installation.
- Manually verify at desktop and mobile widths, theme persistence, navigation, offline/online transitions, keyboard navigation and no horizontal overflow.
- Serve the production SPA with a fallback to index.html for browser-history routes. Production deployment and caching headers are outside this module.

## Known limitations

The npm registry was unreachable in the preparation environment, so dependency resolution, full React type checking, bundling, browser rendering and integration tests are not verified there. The lockfile must be generated locally. No accessibility or performance certification, security audit or load testing has been completed.
