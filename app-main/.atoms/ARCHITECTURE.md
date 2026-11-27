# Architecture — 原子工坊 AtomForge

## Overview

A single-page React application that simulates an AI app-builder workspace. Users describe an app in natural language, watch an agent team plan and build it, then inspect a **real, interactive preview** of the generated app. Projects persist in the browser.

Full-stack: React (shadcn/ui + Vite) frontend plus a FuncSea / Atoms Cloud FastAPI backend (`app/backend`). The build pipeline and generated app previews are still deterministic local simulations, not remote model calls.

## Authentication (FuncSea / Atoms Cloud)

- Backend assembled with `init_template.py --mode backend-only`; resources initialized via `funcsea:initialize` (state READY: database, OIDC, OSS, JWT).
- Template-managed files are reused as-is and must not be rewritten: `src/lib/auth.ts`, `src/contexts/AuthContext.tsx`, `src/pages/AuthCallback.tsx`.
- `AuthProvider` wraps the router in `src/App.tsx`; `/auth/callback` and `/logout/callback` routes are wired.
- Sidebar bottom shows three states: loading, signed-in (initial, name, email, 退出登录), anonymous (访客模式 + 登录 → `client.auth.toLogin()`).
- Login is a real OIDC redirect through the platform; no custom password form or duplicate user table.

## Server persistence

- Table `projects` (created via `funcsea:create_tables`, `create_only: true` → per-user `user_id`, managed `created_at/updated_at`). Columns: `name, prompt(text), kind, accent, model, files_json(text), messages_json(text), steps_json(text), tokens`.
- MCP-generated `models/projects.py`, `services/projects.py`, `routers/projects.py` expose `/api/v1/entities/projects` CRUD scoped to the current user; do not hand-edit them.
- `src/lib/store.ts` exports `projectStore(signedIn)`: signed-in → `serverStore` using `client.entities.projects.*` (JSON columns serialized/parsed, numeric ids, UTC timestamps); guest → `guestStore` in localStorage (`atomforge.projects.v1:guest`, seeded with 3 demos).
- `src/hooks/useProjectStore.ts` returns `{ store, ready, signedIn, scopeKey }`; pages wait for `ready` before loading so signed-in users never see the guest workspace.
- All store methods are async; Home/Build/Project/FullPreview/Usage/Sidebar show loading and error states (toast or inline). Mutations dispatch `STORE_EVENT` so the sidebar refreshes.

## Stack

- React 18 + TypeScript, Vite
- Tailwind CSS + shadcn/ui (Radix primitives)
- react-router-dom for routing
- recharts for the generated dashboard preview
- lucide-react icons

## Routes

| Path | Page | Purpose |
| --- | --- | --- |
| `/` | `pages/Index.tsx` | Workspace home: composer, recent projects, template entry |
| `/build` | `pages/Build.tsx` | Build run: agent steps progress, then creates the project |
| `/project/:id` | `pages/Project.tsx` | Project workspace: preview / files / conversation tabs |
| `/project/:id/preview` | `pages/FullPreview.tsx` | Standalone full-window preview |
| `/templates` | `pages/Templates.tsx` | Template gallery |
| `/usage` | `pages/Usage.tsx` | Usage derived from stored projects |
| `/community` | `pages/Community.tsx` | Honest placeholder module |
| `*` | `NotFound` in `App.tsx` | 404 |

## Data model

`Project` is the only persisted entity (`localStorage`, key `atomforge.projects.v1`):

```ts
Project { id, name, prompt, kind, accent, model, createdAt, updatedAt, files[], messages[], steps[], tokens }
ProjectFile { path, language, content }
ChatMessage { id, role, content, at }
BuildStep { id, agent, role, label, detail, durationMs }
```

`kind` is one of `dashboard | storefront | landing | game | tracker` and selects both the generated file set and the live preview renderer.

## Generation pipeline (deterministic)

`lib/generator.ts`:

1. `inferKind(prompt)` — weighted keyword scoring over Chinese and English terms, tie-broken by fixed kind order.
2. `inferName(prompt, kind)` — subject keyword table (`咖啡`, `花店`, `健身` …) combined with a kind-specific suffix; falls back to a per-kind default name.
3. `buildSteps(kind, model)` — four agent steps (产品/架构/工程/工程) whose details are kind-specific; model choice scales durations.
4. `generateFiles(kind, name, accent)` — a small but real file set per kind with plausible React/TS source, shown in the Files tab.

`lib/store.ts` owns persistence: `listProjects`, `getProject`, `upsertProject`, `removeProject`, plus first-run seeding of three demo projects so the workspace is populated.

## Component structure

```
components/
  brand/Logo.tsx
  layout/AppShell.tsx        sidebar + mobile bar shell
  layout/Sidebar.tsx
  workbench/Composer.tsx     controlled prompt composer
  workbench/ProjectCard.tsx  card + scaled live thumbnail
  workbench/StatusPill.tsx
  workbench/TemplateCard.tsx
  previews/AppPreview.tsx    kind dispatcher, compact flag for thumbnails
  previews/{Dashboard,Storefront,Landing,Game,Tracker}Preview.tsx
```

Preview components are real React apps (chart, cart, form validation, playable tic-tac-toe, checklist CRUD) with their own palettes. `compact` skips chart rendering for cheap thumbnails; thumbnails are scaled 3× windows with interactions disabled.

## Validation

`pnpm run lint && pnpm run build`, then a rendered-page check of the home, build, and project views.