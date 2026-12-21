# Modular Monolith Architecture

A production-grade, highly scalable TypeScript modular monolith architecture designed for enterprise-ready applications. Built with NestJS, Fastify, PostgreSQL, Drizzle ORM, a runtime oRPC transport with REST compatibility, fine-grained authorization, a transactional outbox, distributed caching, and full local observability.

---

## Tech Stack

- **Backend:** NestJS 12 + Fastify 5 + PostgreSQL 16 + Drizzle ORM + Redis 7 + BullMQ + oRPC + Scalar
- **Frontend Web:** TanStack Start 1 (Vite 8 + TanStack Router file-based SSR + streaming) + TanStack Query 5 + Zustand 5 + react-i18next + Tailwind 4 + shadcn base-nova + Base UI 1
- **Capability Packages:**
  - `@repo/contracts`: Zod 4 schemas, oRPC type-safe API contracts, DTO types, pagination & error constants, env schemas (API + VITE_*)
  - `@repo/authorization`: Fine-Grained Authorization engine (RBAC + ReBAC + ABAC) & action vocabulary
  - `@repo/i18n`: Multi-language JSON locale dictionaries (en, es, fr) & locale resolver (I18nService + react-i18next)
  - `@repo/api-client`: Type-safe oRPC client factory (OpenAPI link) with REST compatibility fallback, auto-refresh, tenant + locale + CSRF + idempotency
  - `@repo/ui`: Base UI React 1 + shadcn base-nova + Tailwind 4 + tw-animate-css + CVA + lucide-react (single `globals.css` + `cn()`)
  - `@repo/email`: React Email templates with isolated HTML renderer
  - `@repo/typescript-config`: Centralized TypeScript configurations (TS ~6)
- **Observability:** Grafana + Prometheus + Loki + Alloy + Tempo + cAdvisor + Postgres & Redis Exporters
- **Documentation:** Interactive Scalar API Reference (`@scalar/fastify-api-reference`) & OpenAPI 3.1
- **Tooling & Monorepo:** Turborepo 2.11 + pnpm 10 workspaces + TypeScript ~6 + Vitest 5 (api) + Playwright (web)

---

## System Architecture

```mermaid
flowchart TD

subgraph group_clients["Client Apps"]
  node_web["Web Client<br/>[query-client.tsx]"]
  node_mobile["Mobile Client<br/>[query-client.tsx]"]
end

subgraph group_domains["Domain Modules"]
  node_auth["Auth API<br/>[auth.controller.ts]"]
  node_tenancy["Tenancy API<br/>[organizations.controller.ts]"]
  node_notes["Notes API (Example)<br/>[notes.controller.ts]"]
  node_note_events["Notes Events<br/>[notes-realtime.listener.ts]"]
  node_files["Files API<br/>[files.controller.ts]"]
  node_notifications["Notifications API<br/>[notifications.controller.ts]"]
  node_privacy["Privacy API<br/>[privacy.controller.ts]"]
  node_notification_worker["Delivery Worker<br/>[notification-delivery.worker.ts]"]
end

subgraph group_platform["Platform Services"]
  node_api["API Runtime<br/>[main.ts]"]
  node_sessions["Session Service<br/>[session.service.ts]"]
  node_authorization["Authorization<br/>[authorization.service.ts]"]
  node_realtime["Realtime Service<br/>[realtime.service.ts]"]
  node_sse["SSE Transport<br/>[realtime-sse.controller.ts]"]
  node_storage["Storage Service<br/>[storage.service.ts]"]
  node_queue["Job Queue<br/>[queue.service.ts]"]
  node_email["Email Service<br/>[email.service.ts]"]
  node_metrics["Metrics Service<br/>[metrics.service.ts]"]
end

subgraph group_external["External Systems"]
  node_postgres[("PostgreSQL")]
  node_redis[("Redis")]
  node_object_storage[("Object Storage (S3/MinIO)")]
  node_email_provider["Email Provider (SMTP/Resend)"]
  node_observability["Observability (OTEL/Prometheus)"]
end

node_user(("User"))

node_user -->|"uses"| node_web
node_user -->|"uses"| node_mobile
node_web -->|"requests"| node_api
node_mobile -->|"requests"| node_api
node_api -->|"dispatches"| node_auth
node_api -->|"dispatches"| node_tenancy
node_api -->|"dispatches"| node_notes
node_api -->|"dispatches"| node_files
node_api -->|"dispatches"| node_notifications
node_api -->|"dispatches"| node_privacy
node_api -->|"checks"| node_authorization
node_auth -->|"manages sessions"| node_sessions
node_sessions -->|"stores sessions"| node_redis
node_tenancy -->|"checks access"| node_authorization
node_notes -->|"reads and writes"| node_postgres
node_notes -->|"emits events"| node_note_events
node_note_events -->|"publishes updates"| node_realtime
node_realtime -->|"stores streams"| node_redis
node_realtime -->|"streams events"| node_sse
node_sse -.->|"pushes events to"| node_web
node_sse -.->|"pushes events to"| node_mobile
node_files -->|"reads and writes"| node_postgres
node_files -->|"manages objects"| node_storage
node_storage -->|"transfers objects"| node_object_storage
node_notifications -->|"enqueues delivery"| node_queue
node_queue -->|"persists jobs"| node_redis
node_queue -->|"dispatches jobs"| node_notification_worker
node_notification_worker -->|"requests delivery"| node_email
node_email -.->|"sends email"| node_email_provider
node_privacy -->|"reads and writes"| node_postgres
node_api -->|"records metrics"| node_metrics
node_metrics -.->|"exports telemetry"| node_observability

click node_web "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/web/src/lib/query-client.tsx" _blank
click node_mobile "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/mobile/src/lib/query-client.tsx" _blank
click node_api "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/main.ts" _blank
click node_auth "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/auth/presentation/controllers/auth.controller.ts" _blank
click node_sessions "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/session/session.service.ts" _blank
click node_tenancy "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/tenancy/presentation/controllers/organizations.controller.ts" _blank
click node_authorization "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/authorization/authorization.service.ts" _blank
click node_notes "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/notes/presentation/controllers/notes.controller.ts" _blank
click node_note_events "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/notes/application/listeners/notes-realtime.listener.ts" _blank
click node_files "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/files/presentation/controllers/files.controller.ts" _blank
click node_notifications "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/notifications/presentation/controllers/notifications.controller.ts" _blank
click node_privacy "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/privacy/presentation/controllers/privacy.controller.ts" _blank
click node_realtime "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/realtime/realtime.service.ts" _blank
click node_sse "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/realtime/transports/realtime-sse.controller.ts" _blank
click node_storage "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/storage/storage.service.ts" _blank
click node_queue "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/queue/queue.service.ts" _blank
click node_notification_worker "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/modules/notifications/application/workers/notification-delivery.worker.ts" _blank
click node_email "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/email/email.service.ts" _blank
click node_metrics "https://github.com/ihssmaheel-dev/modular-monolith-starter/blob/main/apps/api/src/infrastructure/metrics/metrics.service.ts" _blank

classDef toneNeutral fill:#f8fafc,stroke:#334155,stroke-width:1.5px,color:#0f172a
classDef toneBlue fill:#dbeafe,stroke:#2563eb,stroke-width:1.5px,color:#172554
classDef toneAmber fill:#fef3c7,stroke:#d97706,stroke-width:1.5px,color:#78350f
classDef toneMint fill:#dcfce7,stroke:#16a34a,stroke-width:1.5px,color:#14532d
classDef toneRose fill:#ffe4e6,stroke:#e11d48,stroke-width:1.5px,color:#881337
classDef toneIndigo fill:#e0e7ff,stroke:#4f46e5,stroke-width:1.5px,color:#312e81
classDef toneTeal fill:#ccfbf1,stroke:#0f766e,stroke-width:1.5px,color:#134e4a
class node_web,node_mobile,node_user toneBlue
class node_auth,node_tenancy,node_notes,node_note_events,node_files,node_notifications,node_privacy,node_notification_worker toneAmber
class node_api,node_sessions,node_authorization,node_realtime,node_sse,node_storage,node_queue,node_email,node_metrics toneMint
class node_postgres,node_redis,node_object_storage,node_email_provider,node_observability toneRose
```

---

## Prerequisites

- **Node.js**: `>=24.21.0 <25`; use the version pinned in `.node-version`. The root `engines` field, CI, and container runtime define the supported release line.
- **pnpm**: `10.34.5` (`corepack enable` then `corepack prepare pnpm@10.34.5 --activate`)
- **Docker**: Docker Engine with Docker Compose v2.17+

---

## Quick Start

```bash
# 1. Install dependencies, configure env, start core services, migrate & seed DB, and build
pnpm bootstrap
pnpm run doctor

# 2. Start API in development mode
pnpm dev
```

For a new product fork, preview and apply the synchronized identity change before adding domain
modules:

```bash
pnpm project:init --name "Acme Portal" --bundle-id com.acme.portal --dry-run
pnpm project:init --name "Acme Portal" --bundle-id com.acme.portal --reset-local-env --yes
```

See [Starting a New Project](docs/STARTING_A_NEW_PROJECT.md) for repository URL synchronization,
the CI drift check, and the manual logo/theme/legal checklist.

---

## Project Structure

```text
├── apps/
│   ├── api/             # NestJS Fastify backend (Modular Monolith + CQRS + FGA + Drizzle)
│   ├── web/             # TanStack Start web (Vite 8 + Router file-based SSR + Query + Zustand + i18n + @repo/ui)
│   ├── mobile/          # Expo native app (expo-router file-based + Query + NativeWind, @repo/contracts + i18n)
├── packages/
│   ├── contracts/       # Zod 4 Schemas, oRPC API contracts, DTO types, constants, env schemas
│   ├── authorization/   # Pure FGA Evaluator (RBAC + ReBAC + ABAC) & Action Vocabulary
│   ├── i18n/            # Multi-language locale dictionaries (en, es, fr) & config, react-i18next resources
│   ├── api-client/      # Type-safe oRPC client + REST compatibility (auto-refresh + CSRF + tenant + locale + idempotency)
│   ├── ui/              # Base UI + shadcn base-nova + Tailwind 4 (globals.css, components, hooks, lib)
│   ├── design-tokens/   # Single token source (active.json → generated web/email/mobile themes)
│   ├── email/           # Email templates (React Email)
│   └── typescript-config/ # Base TypeScript configurations
├── scripts/             # Full-Stack Vertical Slice Generator (pnpm generate:feature)
├── docker/              # Docker Compose services & Observability configuration
└── ai_instructions/     # Architectural laws & guidelines (CORE, FILE_PLACEMENT, FRONTEND, I18N, etc)
```

---

## Available Scripts

### Development & API

```bash
pnpm dev              # Start all (api + web) in development mode (Turborepo)
pnpm dev:api          # Build dependencies and start API (http://localhost:5156)
pnpm dev:api:debug    # Start API with Node inspector on port 9229
pnpm dev:web          # Create web env if needed, build dependencies, and start web (http://localhost:5155)
pnpm dev:mobile       # Create mobile env if needed, build dependencies, and start Expo
pnpm --filter web build # Build the production SSR web bundle
pnpm --filter web start # Run the built SSR web bundle
```

### Full-Stack Vertical Slice Generator

```bash
# Automatically wires contracts, REST + oRPC, API client, backend module, web slice, and mobile slice
pnpm generate:feature <module> <feature> --access=tenant-shared
```

### Build & Verification

```bash
pnpm build            # Build all packages & apps with Turborepo (API + web SSR)
pnpm lint             # Lint all workspaces (oxlint)
pnpm format           # Format code with oxfmt
pnpm format:check     # Check formatting
pnpm typecheck        # Run TypeScript type check across all workspaces (api, web, ui, contracts ...)
pnpm rules:check      # Enforce strict architectural boundaries and dependency rules
pnpm status           # Inspect real-time TCP connectivity & latency across all 15 services
pnpm info             # Alias for pnpm status
pnpm run doctor       # Diagnose toolchain, env, Docker, workspace, and dependency readiness
pnpm test:generator   # Verify the full-stack feature generator remains compilable

# Web shadcn
pnpm dlx shadcn@latest add button -c apps/web   # add ui primitive to @repo/ui (see packages/ui)

pnpm --filter web typecheck
```

pnpm 10 reserves `pnpm doctor` for its package-manager configuration check. Use
`pnpm run doctor` for this repository's complete development-readiness diagnostic.

### Testing

```bash
pnpm test             # Run test suite
pnpm test:unit        # Run unit tests across all packages
pnpm test:integration # Run repository & database integration tests
pnpm test:e2e         # Run end-to-end tests
pnpm test:api:watch   # Run API unit tests in watch mode
```

### Database & Migrations (PostgreSQL + Drizzle ORM)

```bash
pnpm db:generate      # Generate SQL migrations from Drizzle schemas
pnpm db:migrate       # Apply pending migrations to PostgreSQL
pnpm db:migrate:status # Inspect migration status
pnpm db:migrate:lineage # Verify journal/snapshot/checksum lineage and immutable history
pnpm db:migrate:freeze # Record checksums after adding a new append-only migration
pnpm db:migrate:dev   # Push schema changes directly during development
pnpm db:seed          # Seed database with initial development data
pnpm db:studio        # Open Drizzle Studio database viewer
```

### Docker & Infrastructure

```bash
pnpm docker:up        # Start local PostgreSQL, Redis, S3 fixture, Mailpit, pgAdmin
pnpm docker:down      # Stop core infrastructure
pnpm docker:logs      # View infrastructure logs
```

### Local Observability Stack (One-Command)

```bash
pnpm observability:up   # Start Grafana, Prometheus, Loki, Alloy, Tempo, Exporters
pnpm observability:down # Stop observability stack
pnpm observability:logs # Tail telemetry logs
```

---

## Local Service Directory

| Service                  | Local URL / Port                 | Credentials / Purpose                                      |
| :----------------------- | :------------------------------- | :--------------------------------------------------------- |
| **API Backend**          | `http://localhost:5156`          | Fastify API Server (`/api/v1/*`)                           |
| **Web (TanStack Start)** | `http://localhost:5155`          | Vite + SSR (dev) `pnpm --filter web dev`                   |
| **Scalar API Reference** | `http://localhost:5156/api/docs` | Interactive OpenAPI 3.1 Docs                               |
| **Grafana Dashboard**    | `http://localhost:3001`          | `admin / admin` (API, DB, Redis, Traces, Logs)             |
| **Tempo Trace Engine**   | `http://localhost:3200`          | OTLP Traces (`:4318` HTTP / `:4317` gRPC)                  |
| **Alloy Telemetry UI**   | `http://localhost:12345`         | Live Pipeline Graph & Collector Status                     |
| **Prometheus Metrics**   | `http://localhost:9090`          | Time-series Metrics Server                                 |
| **Loki Log Engine**      | `http://localhost:3100`          | High-performance Log Aggregator                            |
| **cAdvisor UI**          | `http://localhost:8081`          | Container Resource & OOM Metrics (`cadvisor`)              |
| **Mailpit Web UI**       | `http://localhost:8025`          | Local SMTP Email Inbox (`:1025`)                           |
| **Email Preview**        | `http://localhost:3002`          | React Email workshop (`pnpm dev:email`)                    |
| **MinIO Console**        | `http://localhost:9001`          | Local S3 fixture only; `minioadmin / minioadmin` (`:9000`) |
| **pgAdmin 4**            | `http://localhost:5050`          | `admin@example.com / admin`                                |

---

## Key Architectural Patterns

### 1. Clean Architecture & CQRS (Backend) + Shared Contracts (Full-Stack)

Every domain module in `apps/api/src/modules/[domain]/` adheres to CQRS:

- **`presentation/`**: Thin Fastify controllers mapping input/output via `@repo/contracts` (`ZodValidationPipe` + `handleResult` + `I18nService`).
- **`application/`**: Single-responsibility `commands/`, `queries/`, and domain event `listeners/`. All return `neverthrow` `Result<T, E>`.
- **`domain/`**: Pure `entities/`, `value-objects/`, `events/`, and domain `errors/` (zero framework deps).
- **`infrastructure/`**: Drizzle table schemas and repositories (`BaseRepository`/`TenantScopedRepository` + `DatabaseService` + `TenantContextService`).

The web client (`apps/web`, TanStack Start) consumes the same schemas/contracts as the API via `react-hook-form` + `zodResolver` + `getApiClient()` (`@repo/api-client`). Its subclients use the live oRPC OpenAPI transport by default, with REST compatibility available during migrations. One source of truth — compiler catches drift.

### 2. Frontend — TanStack Start (Web) + `@repo/ui`

- **Web:** Thin file-based TanStack Router routes (`__root.tsx`, `_app*.tsx`, `auth*.tsx`, `accept-invitation.tsx`) composing feature components from `src/features/[domain]/components/`, `src/router.tsx` + SSR query integration (shared `getQueryClient()`), Zustand persist (localStorage) + TanStack Query with tenant-scoped keys (`src/lib/query-keys.ts`), react-i18next (`src/lib/i18n.tsx`), Tailwind 4 + `@repo/ui` (Base UI + shadcn base-nova + lucide), `src/lib/api.ts` singleton with 401 refresh + tenant + locale + idempotency-key, `src/lib/env.ts` `VITE_API_URL`, locale-aware `src/lib/format.ts` (`date-fns`).
- **UI:** `packages/ui` single `globals.css` + CVA + `cn()`; primitives in `components/ui/`, reusable `DataTable`/`PageHeader`/`EmptyState`/`ConfirmDialog` in `components/composed/`; shadcn CLI `pnpm dlx shadcn@latest add <c> -c apps/web` writes to `packages/ui/src/components/ui`.

### 3. Fine-Grained Authorization (FGA)

Unified **RBAC + ReBAC + ABAC** engine:

- **Action Vocabulary**: Core permissions live in `@repo/authorization`; feature modules own their
  explicit actions (for example, the reference Notes module owns `notes:create`).
- **Relationship-Based Access Control**: Resource ownership (`resource.ownerId === principal.id`).
- **Attribute-Based Access Control**: Dynamic policy predicates (tenant scoping, department matching).
- **Backend Protection**: Controller `@RequirePermission('notes:create')` and application `AuthorizationService.check(...)`.

### 4. Transactional Outbox & Resilient Async Events

- **Guaranteed Event Publishing**: Changes to domain entities and their outgoing domain events are written in the same PostgreSQL transaction.
- **Background Outbox Relay**: An asynchronous worker polls PostgreSQL with `FOR UPDATE SKIP LOCKED`, publishes in-process domain events, retries with exponential backoff, and moves exhausted events to a replayable dead-letter state.

### 5. Zero-Trust Multi-Tenancy

- **Dynamic Mode**: Supports both single-tenant and cloud multi-tenant execution modes via `TENANCY_MODE`.
- **Tenant Context Isolation**: `TenantContextGuard` and `TenantScopedRepository` enforce row-level tenant boundary isolation automatically across all database operations.

### 6. Production operating model

- One deployable modular API and one SSR web image; modules remain independently testable without prematurely splitting into services.
- Write endpoints run inside explicit bounded transactions (`withResultTransaction` / `@Transactional`); read queries run directly without unnecessary transaction overhead unless strict isolation or write-after-read requires one; background jobs use explicit system scope.
- PostgreSQL RLS is defense in depth for tenant-owned tables, while application authorization remains the source of business decisions.
- Access tokens stay in memory in the web client; refresh tokens use host-only `HttpOnly`,
  `Secure` production, `SameSite=Lax` cookies and rotate on use. Mutations also require the readable
  host-only CSRF cookie through a double-submit header.
- Migrations are journaled, locked, and applied before the API starts; images run as non-root users with health checks.

For a new product or module, follow [Starting a New Project](docs/STARTING_A_NEW_PROJECT.md).
For delivery, TLS, secrets, alerting, backups, and load shedding, follow [Production Ops](docs/PRODUCTION_OPS.md).

---

## Health Checks

Mounted at both root and versioned prefixes:

- **Liveness:** `GET /api/v1/health/live`
- **Readiness:** `GET /api/v1/health/ready`
- **Full Diagnostics:** `GET /api/v1/health`

The supplied NGINX deployment also exposes `/health/*` as a stable proxy alias.

- **Prometheus Metrics:** `GET /metrics`

---

## License

MIT
