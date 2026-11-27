# Design Specification — 原子工坊 AtomForge

## Direction & Layout

**Product**: An AI app-builder workspace. The user describes an app in natural language, a simulated agent team (产品 / 架构 / 工程) plans and builds it, and a working preview appears. Audience: indie builders and small product teams who want a credible, professional tool rather than a toy demo.

**Mood**: Nocturnal workshop. Quiet, precise, machine-shop calm with one warm signal color. It should feel like a serious instrument panel — not a consumer chatbot, not a neon "AI" dashboard, not glassmorphic.

**First visual signal / defining idea**: A single oversized prompt composer sitting on a near-black canvas, outlined by a 1px amber rule that glows only on focus. Everything else in the first screen is quieter than that input. The composer is the product.

**Reference**: `assets/images/homepage-candidate-1.png` (selected from five generated candidates). Selection criteria were: (1) makes "describe → build" the unambiguous focal point, (2) reads as a professional engineering tool, (3) information density that supports real project work. Candidate 1 won because its sidebar/canvas split with a gold-rimmed composer communicates exactly that, and its palette (charcoal + warm gold) is distinctive without the overused blue-purple AI gradient. Its composition — 248px rail, breadcrumb header, oversized composer, recent-project row — is preserved. Candidates 2 (editorial paper), 3 (lime terminal), 4 (blueprint grid) and 5 (cream studio) were rejected as weaker matches for an ongoing project workspace: 2 and 5 read as marketing pages, 3 was too low-contrast for dense UI text, 4 shifted the accent to a generic royal blue.

**Layout**
- Fixed left rail 248px on ≥1280px, 216px on 1024–1279px, off-canvas sheet below 1024px with a compact top bar (48px) holding menu + wordmark.
- Canvas: max-width 1240px, generous 32–48px horizontal padding, 28px vertical rhythm between blocks.
- Home: breadcrumb row (28px) → composer block (focal, ~300–380px tall) → quick-start chips row → "最近项目" 3-column grid (2 at md, 1 at sm) → "从这里开始" template row of 3.
- Project view: two-pane workspace — 300px file tree / left column and fluid preview canvas; below 1024px the panes stack with the preview first.
- Build view: single centered column, max-width 760px, agent log as a vertical rail of nodes.

**Do / Don't**
- Do keep amber scarce: primary CTA, focused input border, active nav indicator, running status, one number in a stat.
- Don't use gradients as page backgrounds, glowing card halos, left color-bars on cards, or blurred glass panels.
- Don't center-stack every section; the page is a left-anchored workbench, not a landing page hero.
- Don't use stock photography or decorative illustration; the product's imagery is its own interface (real rendered mini-apps as thumbnails).

## Tokens

**Colors**
- `--background` #0B0B0D (canvas), `--surface` #121216 (cards), `--surface-2` #17171C (raised/hover), `--rail` #0E0E11 (sidebar)
- Borders: #232329 default, #2E2E36 hover, amber #F0B429 at 45% for focus only.
- Text: #F5F5F4 primary, #A1A1AA secondary, #6F6F7B tertiary/labels.
- Primary amber #F0B429; hover #FFC94A; on-amber text #1A1300.
- Status: running #F0B429, success #4ADE80, error #F87171, info #7DD3FC. Each at ≤15% alpha for fills.

**Typography**
- Display/headings: Bricolage Grotesque (600/700), tracking −0.02em, h1 40/44, h2 24/30, h3 17/24.
- Body/UI: Instrument Sans (400/500/600), 14/22 default, 13/20 dense metadata, 12/16 captions and labels (uppercase, +0.08em tracking).
- Mono: JetBrains Mono 400/500 for ids, run status, file paths, counters, token usage.
- Composer headline: 34/40 at ≥1024px, 26/32 below.

**Spacing & shape**
- Scale: 4 / 8 / 12 / 16 / 20 / 28 / 40 / 56.
- Radii: cards 14px, composer 18px, buttons 10px, chips 999px, inputs 10px, thumbnails 10px. Icon buttons are 32px squares with 8px radius (not circles).
- Touch targets ≥40px on mobile, ≥32px desktop for dense controls.

**Elevation**
- Borders carry hierarchy; shadows only on overlays (`0 18px 48px rgba(0,0,0,.55)`) and the composer (`0 0 0 1px rgba(240,180,41,.35), 0 20px 60px -30px rgba(240,180,41,.35)` on focus).
- Sticky top bar: `rgba(11,11,13,.82)` + 1px bottom border, no blur heavier than 8px.

## Shared Patterns & States

- **Composer**: 18px radius surface, 1px border, 16px padding, textarea 15px/24 auto-grow 1–6 rows, footer row with model chip + kind chips + primary button. Empty → disabled button (40% opacity, not hidden). Focus → amber border + ring. Inline error text below in `--destructive` at 12px.
- **Buttons**: primary (amber bg / near-black text), secondary (surface-2 bg, border), ghost (transparent, hover surface-2), destructive (transparent + red text). Hover raises border, never scales the whole layout.
- **Chips**: pill, 28px height, selected = amber 12% fill + amber text + amber border.
- **Project card**: surface, 14px radius, 1px border, 1:1.05 thumbnail area with real mini-app render, then name (15/600), prompt excerpt (13, 2-line clamp), footer row of kind label + mono updated time. Hover: border 2E2E36 and thumbnail lifted 2px.
- **Status pill**: 11px uppercase mono, dot + label; running pulses at 1.6s.
- **Agent step row**: 28px node column with connector line, agent avatar initial, label + detail, mono duration on the right. Running node has amber ring; done node shows check.
- **Empty / error / loading**: empty uses a short instruction plus the primary action; loading uses skeleton blocks (no spinner-only screens); errors state the failure and offer retry.
- **Placeholder destinations** (`社区`, `用量`): real page chrome + honest "该模块尚未开放" panel listing what will appear there. Never a broken link.
- **Motion**: 120ms ease-out for hover, 180ms for panel/route reveals, 260ms for the composer focus ring. Build log ticks at 480ms per step. No parallax, no auto-rotating carousels, no scroll-triggered reveals; all primary content visible on first paint.
- **Accessibility**: focus-visible 2px amber ring with 2px offset everywhere; all icon-only buttons carry `aria-label`; contrast ≥4.5:1 for body text; nav is a real `<nav>` with `aria-current`; the build log uses `role="status" aria-live="polite"`.

## Media

- Real photography is unnecessary and would weaken the workshop metaphor: the product's primary visual is the interface itself.
- Project thumbnails and previews are **rendered React mini-apps** (dashboard with a live Recharts area chart, storefront grid, landing hero, playable tic-tac-toe), not images. This keeps previews honest and instant.
- No abstract gradient or SVG art is used as a substitute for content. The only decorative graphics are the geometric amber logo mark (inline SVG) and a 1px dotted grid used inside the build canvas at 4% opacity.
- Product imagery in the storefront preview uses flat CSS color blocks with typographic labels, deliberately stylized as generated content.