-- D1 migration 0014: pause unattended discovery and revision publishing by default.
-- This is intentionally a settings-only migration; it does not delete jobs,
-- candidates, documents, resource rows or R2 objects.

INSERT INTO acquisition_settings (key, value, updated_at)
VALUES ('automatic_discovery_enabled', '0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value='0', updated_at=datetime('now');

INSERT INTO acquisition_settings (key, value, updated_at)
VALUES ('scheduler_enabled', '0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value='0', updated_at=datetime('now');

INSERT INTO acquisition_settings (key, value, updated_at)
VALUES ('discovery_enabled', '0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value='0', updated_at=datetime('now');

INSERT INTO acquisition_settings (key, value, updated_at)
VALUES ('autonomous_publishing_enabled', '0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value='0', updated_at=datetime('now');
