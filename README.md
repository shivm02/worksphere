# WorkSphere

Multi-tenant project management & workflow automation. Next.js (UI) → Express (business API, owns all data) → PostgreSQL; FastAPI (stateless analytics); outbox worker for notifications.

## Run locally
```bash
cp .env.example .env   # fill in placeholders
docker compose up --build        # UI on http://localhost:3000
```
Without Docker: start Postgres, then
```bash
cd api && npm ci && DATABASE_URL=postgres://postgres@localhost:5432/worksphere npm run dev   # migrates on boot, runs worker in-process
cd analytics && pip install -r requirements.txt && SERVICE_TOKEN=x uvicorn app.main:app --port 8000
cd web && npm ci && npm run dev
```
## Tests
```bash
cd api && TEST_DATABASE_URL=postgres://postgres@localhost:5432/worksphere_test npm test   # needs a real Postgres (creates/drops the test DB)
cd analytics && pip install -r requirements-dev.txt && python -m pytest -q
cd web && npm test
```
Verified in the build sandbox: API 15/15, analytics 7/7, web 3/3, `next build` and `tsc` clean.

## Key design decisions
- **Tenancy**: every table carries `org_id`; the tenant middleware checks membership in the DB on every request and every query filters by `org_id`. Cross-tenant ids return 404; wrong org in the path returns 403.
- **Concurrent edits (capstone)**: optimistic locking via `tasks.version`. `UPDATE … WHERE version=$expected`: exactly one racing writer wins, the rest get `409 version_conflict` with the current state. Test fires 20 parallel writers → 1×200, 19×409.
- **History**: `activity` rows (from/to version + field diffs) are written in the same transaction as the change.
- **No duplicate notifications**: transactional outbox (`dedupe_key` unique) + `notifications UNIQUE(user_id, dedupe_key)`; worker claims with `FOR UPDATE SKIP LOCKED`, exponential backoff, dead-letter after 5 attempts, `requeueDead()` for recovery.
- **Auth**: 15-min JWT access token; opaque refresh tokens stored hashed, rotated on use; replaying a rotated token revokes the whole family. Passwords bcrypt.
- **Service boundaries**: Express owns all business data; FastAPI receives only the slice to analyse and holds no state.
- **Why raw `pg` instead of an ORM**: explicit transactions/locking and SQL you can review; trade-off is more hand-written SQL.

## Architecture
```mermaid
flowchart LR
  B[Browser] --> W[Next.js web]
  W -- /api rewrite --> A[Express API]
  A --> P[(PostgreSQL)]
  A -- service token --> F[FastAPI analytics]
  K[Outbox worker] --> P
```
See `docs/STATUS.md` for an honest per-assessment status and known gaps.
