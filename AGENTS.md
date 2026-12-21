# UI components

UI SDK (`@ui-sdk/react` and `@ui-sdk/core`) is the base for all interactive UI primitives, styled consistently with `base-nova` in `components.json`.

For user-interface work, first look for a matching component in `src/components/ui` and use it. If it is missing, add it in `src/components/ui` built on `@ui-sdk/react` (or `@ui-sdk/core` when `@ui-sdk/react` does not ship it) in the `base-nova` style.

Before using or adding UI SDK components, follow the `ui-sdk` skill if installed and read `node_modules/@ui-sdk/react/docs/llms.txt`. When creating a custom UI SDK component or behavior, find the relevant heading in `node_modules/@ui-sdk/react/docs/core.md` and read `node_modules/@ui-sdk/react/docs/rendering.md`.

# Next.js App Router conventions

Keep the existing project layout authoritative: domain logic and data reads live in `src/lib/<domain>/` (shared with the `tsx` worker, API routes, and agent tools, so keep `src/lib/` runtime-neutral without `import "server-only"`), UI components in `src/components/<domain>/`, and Server Actions in `src/app/(app)/*-actions.ts` (or route-local `actions.ts`).

Use the `nextjs-app-architecture` skill for page composition (synchronous pages, page-owned `<Suspense>` boundaries, co-located skeletons), Server/Client leaf boundaries, form/UX interaction patterns, and route audits — keeping the layout above authoritative over `src/features/`. Apply its `cacheComponents` rules (`'use cache'`, `cacheTag`, `updateTag`) only when `cacheComponents: true` is enabled in `next.config.ts`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
