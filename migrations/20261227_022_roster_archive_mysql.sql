-- Manual operational migration, MySQL 8.x. Not run by startup or deploy.
-- Old rosters kept for reference only: no FK to, and no read or write of, crewcheck_platform_rosters.
CREATE TABLE IF NOT EXISTS crewcheck_roster_archive (
  owner_id VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  size INT UNSIGNED NOT NULL,
  roster_year SMALLINT UNSIGNED NULL,
  roster_month TINYINT UNSIGNED NULL,
  archived_at DATETIME(3) NOT NULL,
  roster JSON NULL,
  pdf MEDIUMBLOB NULL,
  -- Set when the user removes the file, so other devices remove their copy instead of sending it back.
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (owner_id, sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
