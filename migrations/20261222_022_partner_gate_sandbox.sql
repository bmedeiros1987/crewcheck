-- Additive, operator-applied. Partner gate API: homologation credentials, watches and webhooks.
-- No runtime DDL. Times are UTC DATETIME(3) written by the application.
CREATE TABLE IF NOT EXISTS crewcheck_partner_gate_keys (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  label VARCHAR(120) NOT NULL,
  key_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  scopes VARCHAR(200) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  window_started_at DATETIME(3) NULL,
  window_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_partner_gate_key_hash (key_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crewcheck_partner_gate_sandbox (
  key_id BIGINT UNSIGNED NOT NULL,
  occurrence_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  flight VARCHAR(16) NOT NULL,
  origin CHAR(3) NOT NULL,
  destination CHAR(3) NOT NULL,
  gate VARCHAR(8) NOT NULL,
  observed_at DATETIME(3) NOT NULL,
  PRIMARY KEY (key_id, occurrence_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crewcheck_partner_gate_hooks (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  key_id BIGINT UNSIGNED NOT NULL,
  url VARCHAR(1000) NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  failures INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  KEY ix_partner_gate_hook_owner (key_id, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crewcheck_partner_gate_watch (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  key_id BIGINT UNSIGNED NOT NULL,
  occurrence_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  flight VARCHAR(16) NOT NULL,
  origin CHAR(3) NOT NULL,
  destination CHAR(3) NOT NULL,
  departure_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  last_gate VARCHAR(8) NULL,
  last_observed_at DATETIME(3) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_partner_gate_watch (key_id, occurrence_key),
  KEY ix_partner_gate_watch_due (active, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crewcheck_partner_gate_outbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  key_id BIGINT UNSIGNED NOT NULL,
  hook_id BIGINT UNSIGNED NOT NULL,
  watch_id BIGINT UNSIGNED NULL,
  payload TEXT NOT NULL,
  state VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  http_status INT NULL,
  error_code VARCHAR(48) NULL,
  next_attempt_at DATETIME(3) NOT NULL,
  delivered_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_partner_gate_outbox (event_id, hook_id),
  KEY ix_partner_gate_outbox_due (state, next_attempt_at),
  KEY ix_partner_gate_outbox_watch (watch_id, state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
