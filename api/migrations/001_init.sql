CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE, name text NOT NULL, password_hash text NOT NULL, is_platform_admin boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE TYPE org_role AS ENUM ('owner','project_manager','member','auditor');
CREATE TABLE memberships (org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, role org_role NOT NULL, PRIMARY KEY (org_id, user_id));
CREATE INDEX memberships_user_idx ON memberships(user_id);
CREATE TABLE invitations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, email text NOT NULL, role org_role NOT NULL, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, accepted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE teams (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name text NOT NULL, UNIQUE (org_id, name));
CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name text NOT NULL, description text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_hold','done','archived')), created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, name));
CREATE INDEX projects_org_idx ON projects(org_id, created_at DESC);
CREATE TABLE milestones (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title text NOT NULL, due_date date);
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  milestone_id uuid REFERENCES milestones(id) ON DELETE SET NULL,
  title text NOT NULL, description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','review','done')),
  priority int NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  assignee_id uuid REFERENCES users(id), due_date date,
  version int NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX tasks_project_idx ON tasks(org_id, project_id, status);
CREATE INDEX tasks_assignee_idx ON tasks(org_id, assignee_id) WHERE assignee_id IS NOT NULL;
CREATE TABLE comments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, author_id uuid NOT NULL REFERENCES users(id), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE attachments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, object_key text NOT NULL, filename text NOT NULL, size_bytes bigint NOT NULL, uploaded_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
-- append-only history of every change (activity timeline + audit)
CREATE TABLE activity (id bigserial PRIMARY KEY, org_id uuid NOT NULL, task_id uuid, actor_id uuid, action text NOT NULL, from_version int, to_version int, changes jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX activity_task_idx ON activity(task_id, id);
CREATE TABLE audit_logs (id bigserial PRIMARY KEY, org_id uuid, actor_id uuid, action text NOT NULL, target text, request_id text, created_at timestamptz NOT NULL DEFAULT now());
-- transactional outbox: written in the SAME tx as the task change, so no lost/phantom events
CREATE TABLE outbox (id bigserial PRIMARY KEY, org_id uuid NOT NULL, event_type text NOT NULL, dedupe_key text NOT NULL UNIQUE, payload jsonb NOT NULL, attempts int NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','dead')), last_error text, next_run_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX outbox_due_idx ON outbox(next_run_at) WHERE status='pending';
CREATE TABLE notifications (id bigserial PRIMARY KEY, org_id uuid NOT NULL, user_id uuid NOT NULL, dedupe_key text NOT NULL, message text NOT NULL, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, dedupe_key));
CREATE TABLE refresh_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, family_id uuid NOT NULL, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, revoked_at timestamptz, replaced_by uuid);
CREATE TABLE workflow_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, name text NOT NULL, trigger_status text NOT NULL, action jsonb NOT NULL, enabled boolean NOT NULL DEFAULT true);
