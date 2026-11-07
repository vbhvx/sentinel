-- One-time authorisation codes issued by the simulated Google/GitHub screens (authorisation code flow with PKCE).
CREATE TABLE oauth_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  provider text NOT NULL CHECK (provider IN ('google','github')),
  state text NOT NULL,
  code_challenge text NOT NULL,
  email citext NOT NULL,
  name text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
