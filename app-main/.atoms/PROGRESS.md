---
last_updated: 2026-11-25T07:37:32Z
---

# Requirements & Progress

## Requirements Overview

Build an Atoms-like AI app-builder web application ("原子工坊 AtomForge"): describe an app in natural language, watch an agent team plan/build it, then interact with a real generated preview. Frontend only, projects persist in localStorage.

## User Stories

- As a builder, I describe an app in one prompt and get a runnable version in seconds.
- As a builder, I can see the agent plan step by step during a build.
- As a builder, I can reopen a project, interact with its live preview, read its files, and send follow-up requests.
- As a builder, I can start from a template or see my token usage across projects.

## Task Breakdown
| ID | Task | Assignee | Status | Deps |
|----|------|----------|--------|------|
| T1 | Design reference: generate + select 5 homepage candidates | Alex | done | - |
| T2 | DESIGN.md + ARCHITECTURE.md | Alex | done | T1 |
| T3 | Theme tokens, fonts, tailwind extension | Alex | done | T2 |
| T4 | Data layer: types, deterministic generator, localStorage store | Alex | done | T3 |
| T5 | Five interactive app previews + dispatcher | Alex | done | T4 |
| T6 | Shell, sidebar, composer, project card, status pill | Alex | done | T3 |
| T7 | Pages: Home, Build, Project, FullPreview, Templates, Usage, Community + routes | Alex | done | T5,T6 |
| T8 | Validation: lint + build + rendered UI check | Alex | done | T7 |
| T9 | FuncSea backend (`backend-only`) + resource init | Alex | done | T8 |
| T10 | Wire AuthProvider, auth-scoped project store, sidebar login/logout | Alex | done | T9 |
| T11 | Validation for auth: tsc + lint + build + rendered check | Alex | done | T10 |
| T12 | Server `projects` table + async store (server for signed-in, local for guests) | Alex | done | T11 |
| T13 | Validation for server persistence: tsc + lint + build + preview restart + rendered check | Alex | done | T12 |

## Progress Log
- 2026-11-24: Selected candidate 1 (charcoal + amber workbench) from five generated references; recorded rationale in DESIGN.md.
- 2026-11-24: Implemented theme tokens, Bricolage Grotesque / Instrument Sans / JetBrains Mono fonts.
- 2026-11-24: Built data layer with deterministic kind inference, file generation, seeded demo projects.
- 2026-11-24: Built five real interactive previews (recharts dashboard, cart storefront, landing form, playable tic-tac-toe, habit tracker).
- 2026-11-24: Built all routes and pages; lint + build pass; rendered home screen check passed (grade 5).
- 2026-11-25: Added Atoms Cloud login (OIDC) with sidebar signed-in/guest states.
- 2026-11-25: Added server `projects` table; signed-in users persist projects via backend CRUD, guests stay local; tsc + lint + build pass, full-stack preview restarted, render check grade 5.
- 2026-11-25: Added signed-out landing page (`pages/Landing.tsx`); `/` shows Landing for guests, Workbench after login; prompts typed before login are restored via `PENDING_PROMPT_KEY`; tsc + lint + build pass, render check grade 4.
- 2026-11-25: Added theme system: white-based light theme (default) + dark + follow-system; CSS variables in index.css (`.light`/`.dark`), `ThemeContext` + `ThemeSwitcher` (landing header, sidebar, settings page), no-flash boot script in index.html; hardcoded hex replaced by tokens (surface/rail/canvas/border-strong/primary-hover); render check grade 4.
- 2026-11-25: Replaced platform OIDC login with simple username+password auth: `accounts` table (unique username, PBKDF2 hash), `routers/simple_auth.py` (`/api/v1/simple-auth/register|login|me`, issues app JWT with `sub=acct_<id>`), generated public `routers/accounts.py` deleted; frontend `SessionContext` (token in `localStorage.token`, used by web SDK) + `/login` page with login/register tabs; landing header has 注册/登录 entries; tsc + lint + build + py check pass.

- Project detail page reworked into an Atoms-style two-column layout: chat on the left, preview/files tabs on the right (mobile switches panels via tabs); lint/build passed.
