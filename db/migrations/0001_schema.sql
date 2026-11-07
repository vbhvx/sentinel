-- Sentinel schema. Simulation only: fictional instruments, virtual funds, simulated billing and mail.
-- One database, one schema. The design's app/risk schema split and row-level security are replaced by workspace_id scoping in every query (see docs).
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------------------------------------------- platform

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated','delete_pending')),
  deactivated_at timestamptz,
  delete_requested_at timestamptz,
  totp_secret_enc text,
  totp_enabled boolean NOT NULL DEFAULT false,
  email_otp_enabled boolean NOT NULL DEFAULT false,
  org_name text NOT NULL DEFAULT '',
  role_title text NOT NULL DEFAULT '',
  use_case text NOT NULL DEFAULT '',
  theme text NOT NULL DEFAULT 'system' CHECK (theme IN ('system','light','dark')),
  locale text NOT NULL DEFAULT 'en',
  timezone text NOT NULL DEFAULT 'UTC',
  notif_prefs jsonb NOT NULL DEFAULT '{"breach":true,"quality":true,"snapshot":true,"invites":true,"product":false}',
  onboarding_step int NOT NULL DEFAULT 1,
  onboarding_done boolean NOT NULL DEFAULT false,
  signup_plan text,
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_auth_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  mfa_pending boolean NOT NULL DEFAULT false,
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON sessions(user_id) WHERE revoked_at IS NULL;

CREATE TABLE email_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify','reset','otp')),
  token_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX email_tokens_open ON email_tokens(user_id, purpose) WHERE consumed_at IS NULL;
CREATE INDEX email_tokens_hash ON email_tokens(token_hash);

CREATE TABLE recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz
);
CREATE INDEX recovery_codes_user ON recovery_codes(user_id);

-- OAuth links. No provider is configured in this build, so the table stays empty; the profile page lists whatever is here.
CREATE TABLE oauth_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google','github')),
  subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, subject)
);

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','team')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','analyst','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_user ON memberships(user_id);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email citext NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','analyst','viewer')),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invitations_ws ON invitations(workspace_id);

CREATE TABLE subscriptions (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('free','pro','team')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','canceled')),
  period_start timestamptz NOT NULL DEFAULT now(),
  period_end timestamptz NOT NULL DEFAULT now() + interval '30 days',
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scheduled_plan text CHECK (scheduled_plan IN ('free','pro','team'))
);

CREATE TABLE payment_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  brand text NOT NULL,
  last4 text NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
  exp_month int NOT NULL CHECK (exp_month BETWEEN 1 AND 12),
  exp_year int NOT NULL,
  holder text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  number text NOT NULL UNIQUE,
  plan text NOT NULL,
  amount_cents int NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL DEFAULT 'paid',
  description text NOT NULL,
  card_last4 text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL UNIQUE,
  key_hash text NOT NULL,
  scopes text[] NOT NULL CHECK (scopes <@ ARRAY['snapshot:write','risk:read','alert:read']::text[] AND cardinality(scopes) > 0),
  expires_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_ws ON api_keys(workspace_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('user','api_key','system')),
  actor_id text NOT NULL,
  actor_label text NOT NULL,
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}',
  ip text NOT NULL DEFAULT '',
  prev_hash text NOT NULL,
  hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_ws ON audit_log(workspace_id, id DESC);

-- Append-only: rows are inserted and removed only with their workspace (cascade); never edited.
CREATE FUNCTION audit_no_update() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_no_update();

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  href text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author text NOT NULL CHECK (author IN ('user','support')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checklist_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item text NOT NULL,
  done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item)
);

-- Simulated mail outbox. Nothing is ever sent anywhere.
CREATE TABLE dev_mail (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email citext NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  link text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dev_mail_to ON dev_mail(to_email, created_at DESC);

-- ------------------------------------------------------------------------------------------------------------------ risk

-- Bundled reference data for the fictional instruments. Users override per workspace in `classifications`.
CREATE TABLE reference_instruments (
  symbol text PRIMARY KEY CHECK (symbol ~ '^[A-Z0-9._-]{1,16}$'),
  name text NOT NULL,
  asset_class text NOT NULL,
  sector text NOT NULL,
  region text NOT NULL,
  currency text NOT NULL
);

CREATE TABLE portfolios (
  id text PRIMARY KEY CHECK (id ~ '^pf_[0-9a-z]{26}$'),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  base_currency text NOT NULL DEFAULT 'USD' CHECK (base_currency IN ('USD','EUR','GBP')),
  allow_short boolean NOT NULL DEFAULT false,
  cash_policy text NOT NULL DEFAULT 'no_margin' CHECK (cash_policy IN ('no_margin','allow_negative')),
  stale_limit_days int NOT NULL DEFAULT 3 CHECK (stale_limit_days BETWEEN 0 AND 30),
  restricted boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX portfolios_ws ON portfolios(workspace_id);

-- Portfolio-level access (ABAC) for restricted portfolios: owners and admins always have access; others need a grant.
CREATE TABLE portfolio_access (
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('view','edit')),
  PRIMARY KEY (portfolio_id, user_id)
);

CREATE TABLE snapshots (
  id text PRIMARY KEY CHECK (id ~ '^snap_[0-9a-z]{26}$'),
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  source text NOT NULL CHECK (source IN ('ui','csv','api','sample')),
  net_flow numeric(24,6) NOT NULL DEFAULT 0,
  cash numeric(24,6) NOT NULL DEFAULT 0,
  raw jsonb NOT NULL,
  version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'normalised' CHECK (status IN ('received','normalised','computing','ready','failed','stale')),
  error text,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (portfolio_id, as_of)
);
CREATE INDEX snapshots_pf ON snapshots(portfolio_id, as_of DESC);

CREATE TABLE holdings (
  snapshot_id text NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  symbol text NOT NULL,
  quantity numeric(24,6) NOT NULL,
  price numeric(24,6),                 -- as supplied, null when the position had no price that day
  price_used numeric(24,6),            -- supplied price, or the last known price while within the stale limit
  price_date date,                     -- the date price_used was observed
  currency text NOT NULL,
  fx_rate numeric(24,8) NOT NULL,      -- base-currency units per one unit of `currency` on as_of
  market_value numeric(24,6) NOT NULL, -- in base currency; 0 when excluded
  asset_class text NOT NULL DEFAULT 'Unclassified',
  sector text NOT NULL DEFAULT 'Unclassified',
  region text NOT NULL DEFAULT 'Unclassified',
  stale boolean NOT NULL DEFAULT false,
  excluded boolean NOT NULL DEFAULT false,
  PRIMARY KEY (snapshot_id, symbol)
);

CREATE TABLE classifications (
  id text PRIMARY KEY CHECK (id ~ '^cls_[0-9a-z]{26}$'),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  symbol text NOT NULL CHECK (symbol ~ '^[A-Z0-9._-]{1,16}$'),
  asset_class text NOT NULL,
  sector text NOT NULL,
  region text NOT NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, symbol)
);

CREATE TABLE limits (
  id text PRIMARY KEY CHECK (id ~ '^lim_[0-9a-z]{26}$'),
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('max_position_weight','bucket_weight','leverage','gross_exposure','net_exposure_pct','top1','top3','top5','top10','hhi','effective_n','sector_hhi','asset_hhi','drawdown','max_drawdown','coverage_pct','var95','var99')),
  scope jsonb NOT NULL DEFAULT '{"dim":"portfolio"}',
  operator text NOT NULL CHECK (operator IN ('>','>=','<','<=')),
  threshold numeric NOT NULL CHECK (threshold = threshold AND threshold NOT IN ('Infinity','-Infinity')),
  severity text NOT NULL DEFAULT 'WARN' CHECK (severity IN ('INFO','WARN','CRITICAL')),
  cooldown_minutes int NOT NULL DEFAULT 60 CHECK (cooldown_minutes BETWEEN 0 AND 10080),
  enabled boolean NOT NULL DEFAULT true,
  locked boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  last_notified_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX limits_pf ON limits(portfolio_id) WHERE enabled;

CREATE TABLE metrics (
  snapshot_id text PRIMARY KEY REFERENCES snapshots(id) ON DELETE CASCADE,
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  nav double precision NOT NULL,
  gross double precision NOT NULL,
  net double precision NOT NULL,
  long_mv double precision NOT NULL,
  short_mv double precision NOT NULL,
  leverage double precision NOT NULL,
  top1 double precision NOT NULL,
  top3 double precision NOT NULL,
  top5 double precision NOT NULL,
  top10 double precision NOT NULL,
  hhi double precision NOT NULL,
  effective_n double precision NOT NULL,
  sector_hhi double precision NOT NULL,
  asset_hhi double precision NOT NULL,
  max_position_weight double precision NOT NULL,
  drawdown double precision NOT NULL,
  max_drawdown double precision NOT NULL,
  coverage_pct double precision NOT NULL,
  var95 double precision,
  var99 double precision,
  var_status text NOT NULL DEFAULT 'ok',
  model_version text NOT NULL,
  inputs_hash text NOT NULL,
  snapshot_version int NOT NULL,
  detail jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX metrics_pf ON metrics(portfolio_id, as_of DESC);

-- Narrow derived copy for chart queries.
CREATE TABLE metric_series (
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  metric text NOT NULL,
  as_of date NOT NULL,
  value double precision NOT NULL,
  PRIMARY KEY (portfolio_id, metric, as_of)
);

CREATE TABLE nav_series (
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  nav double precision NOT NULL,
  net_flow double precision NOT NULL DEFAULT 0,
  twr_return double precision NOT NULL DEFAULT 0,
  idx double precision NOT NULL DEFAULT 1,
  peak_idx double precision NOT NULL DEFAULT 1,
  drawdown double precision NOT NULL DEFAULT 0,
  PRIMARY KEY (portfolio_id, as_of)
);

CREATE TABLE alerts (
  id text PRIMARY KEY CHECK (id ~ '^alt_[0-9a-z]{26}$'),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  portfolio_id text NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  limit_id text REFERENCES limits(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'LIMIT' CHECK (kind IN ('LIMIT','DATA_QUALITY','STALE_DATA')),
  title text NOT NULL,
  metric text NOT NULL,
  operator text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
  severity text NOT NULL CHECK (severity IN ('INFO','WARN','CRITICAL')),
  first_breached_at timestamptz NOT NULL DEFAULT now(),
  last_evaluated_at timestamptz NOT NULL DEFAULT now(),
  current_value double precision NOT NULL,
  threshold double precision NOT NULL,
  limit_version int,
  snapshot_id text REFERENCES snapshots(id) ON DELETE SET NULL,
  as_of date,
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  ack_note text,
  resolved_at timestamptz,
  resolved_by text,
  escalated boolean NOT NULL DEFAULT false,
  contributors jsonb NOT NULL DEFAULT '[]',
  scope_label text NOT NULL DEFAULT ''
);
CREATE INDEX alerts_pf ON alerts(portfolio_id, status);
CREATE INDEX alerts_ws_open ON alerts(workspace_id, first_breached_at DESC) WHERE status IN ('OPEN','ACKNOWLEDGED');
-- at most one live alert per limit; a re-breach after resolution is a new row
CREATE UNIQUE INDEX alerts_one_live_per_limit ON alerts(limit_id) WHERE limit_id IS NOT NULL AND status IN ('OPEN','ACKNOWLEDGED');
CREATE UNIQUE INDEX alerts_one_live_system ON alerts(portfolio_id, kind) WHERE kind <> 'LIMIT' AND status IN ('OPEN','ACKNOWLEDGED');

CREATE TABLE alert_events (
  id bigserial PRIMARY KEY,
  alert_id text NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL,
  actor text NOT NULL DEFAULT 'system',
  payload jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX alert_events_alert ON alert_events(alert_id, id);

-- Postgres-backed queue (FOR UPDATE SKIP LOCKED). Jobs of one portfolio run in as_of order, one at a time.
CREATE TABLE jobs (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('compute','recompute_stale','sweep')),
  portfolio_id text REFERENCES portfolios(id) ON DELETE CASCADE,
  snapshot_id text REFERENCES snapshots(id) ON DELETE CASCADE,
  snapshot_version int,
  as_of date,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','failed')),
  attempts int NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX jobs_pending ON jobs(portfolio_id, as_of) WHERE status IN ('pending','running');

-- Domain events. Written in the same transaction as the state change; the dispatcher turns them into notifications, mail and webhooks,
-- and the SSE stream reads them. Per-workspace order is the id order.
CREATE TABLE outbox (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX outbox_pending ON outbox(id) WHERE dispatched_at IS NULL;
CREATE INDEX outbox_ws ON outbox(workspace_id, id);

CREATE TABLE webhooks (
  id text PRIMARY KEY CHECK (id ~ '^wh_[0-9a-z]{26}$'),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret_enc text NOT NULL,
  events text[] NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  idempotency_key text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX webhooks_idem ON webhooks(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE webhook_deliveries (
  id bigserial PRIMARY KEY,
  webhook_id text NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','dead')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status int,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  UNIQUE (webhook_id, event_id)
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries(next_attempt_at) WHERE status = 'pending';

-- Reference data for the fictional instruments (symbols are made up; none is a real security).
INSERT INTO reference_instruments(symbol, name, asset_class, sector, region, currency) VALUES
 ('ACME','Acme Systems','Equity','Technology','North America','USD'),
 ('NIMBUS','Nimbus Cloud','Equity','Technology','North America','USD'),
 ('QUARK','Quark Semiconductors','Equity','Technology','Asia Pacific','USD'),
 ('VERTEX','Vertex Software','Equity','Technology','Europe','EUR'),
 ('HELIX','Helix Therapeutics','Equity','Healthcare','North America','USD'),
 ('PULSE','Pulse Medical','Equity','Healthcare','Europe','EUR'),
 ('CURA','Cura Pharma','Equity','Healthcare','North America','USD'),
 ('BOREAL','Boreal Energy','Equity','Energy','North America','USD'),
 ('SOLARA','Solara Power','Equity','Energy','Europe','EUR'),
 ('TERRA','Terra Utilities','Equity','Utilities','Europe','EUR'),
 ('LUMEN','Lumen Grid','Equity','Utilities','North America','USD'),
 ('KESTREL','Kestrel Bank','Equity','Financials','Europe','GBP'),
 ('MERIDIAN','Meridian Capital','Equity','Financials','North America','USD'),
 ('HARBOR','Harbor Insurance','Equity','Financials','North America','USD'),
 ('FORGE','Forge Industrial','Equity','Industrials','North America','USD'),
 ('TALON','Talon Aerospace','Equity','Industrials','Europe','GBP'),
 ('ROVER','Rover Logistics','Equity','Industrials','Asia Pacific','USD'),
 ('MARKET','Marketplace Retail','Equity','Consumer','North America','USD'),
 ('HEARTH','Hearth Foods','Equity','Consumer','Europe','EUR'),
 ('ZENITH','Zenith Brands','Equity','Consumer','Asia Pacific','USD'),
 ('GOVT10','Fictional 10Y Government Bond Fund','Bond','Government','North America','USD'),
 ('GOVT2','Fictional 2Y Government Bond Fund','Bond','Government','North America','USD'),
 ('CORP5','Fictional Corporate Bond Fund','Bond','Corporate Credit','North America','USD'),
 ('EUBOND','Fictional Euro Bond Fund','Bond','Government','Europe','EUR'),
 ('GILTX','Fictional Gilt Fund','Bond','Government','Europe','GBP'),
 ('GOLDX','Fictional Gold Trust','Commodity','Precious Metals','Global','USD'),
 ('OILX','Fictional Crude Oil Fund','Commodity','Energy','Global','USD'),
 ('REITX','Fictional Property Trust','Real Estate','Real Estate','North America','USD'),
 ('EMX','Fictional Emerging Markets Fund','Equity','Diversified','Emerging Markets','USD'),
 ('WORLDX','Fictional World Index Fund','Equity','Diversified','Global','USD');
