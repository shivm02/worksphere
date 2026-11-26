# Status against the 15 assessments (honest)

Legend: **Done** = implemented and tested here · **Partial** = working core, gaps listed · **Not done** = needs your infra/accounts.

| # | Assessment | Status | Notes |
|---|---|---|---|
| 01 | Frontend architecture | Partial | Next.js App Router, TS, Tailwind, role-aware nav, accessible forms, conflict dialog. Only login/register and the Work board exist; no members/invite/audit pages, no admin layout, no Playwright. Tokens in sessionStorage (should be httpOnly cookies via BFF). |
| 02 | Express core API | Partial | Orgs, invitations, teams, projects, milestones (create only), tasks/subtasks, comments, activity, notifications, audit log, workflow rules, versioned `/api/v1`. No attachments endpoint, no update/delete for most entities, no OpenAPI route generation. |
| 03 | PostgreSQL model | Done | Constraints, FKs, indexes, migrations runner. No ER diagram image yet (tables in `migrations/001_init.sql`). |
| 04 | Auth & authz | Done | Rotation + reuse detection, logout revocation, RBAC, tenant checks. No rate limiting / lockout. Platform-admin role exists in DB but has no endpoints. |
| 05 | Python processing | Done | Streaming JSONL/CSV, overdue + cycle time, skipped-row handling, benchmark test. No CSV/JSON report writer CLI. |
| 06 | FastAPI analytics | Done (standalone) | Auth, validation, health. **Not yet called by Express** (no analytics route in the API). |
| 07 | Real-time & queues | Partial | Outbox worker with retries/backoff/dead-letter/idempotency tested. **No WebSocket/SSE real-time updates; Redis/BullMQ not used** (Postgres outbox instead; Redis is in compose but unused). |
| 08 | Third-party integrations | Not done | No email/object storage/webhook code. Invitation email is a stub (dev returns the token). |
| 09 | Docker | Partial | Dockerfiles, compose with internal network, healthchecks, volumes, non-root. **Not built/run here (no Docker in sandbox).** API image uses tsx, not compiled JS. |
| 10 | Git collaboration | Not done | No repo history, CODEOWNERS, PR templates. |
| 11 | CI/CD | Partial | CI for lint-less typecheck/tests/build/image push. No lint, SAST, staging/prod deploy, rollback. |
| 12 | Testing strategy | Partial | API integration (tenancy, RBAC, races, retries), pytest, one web unit test. No component tests with RTL, no Playwright. |
| 13 | API docs | Not done | No OpenAPI/Postman. |
| 14 | Production deployment | Not done | Needs your VM/domain. No HTTPS/proxy/backups configured. |
| 15 | Incident response | Partial | Failure injection (`FAIL_EVENT_TYPE`) and dead-letter recovery tested. No drills/RCA docs, no diagrams beyond README. |

Capstone challenge (concurrent edits, full history, no duplicate notifications): implemented and covered by tests.
