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

-- Park work already waiting in the queues. These rows are retained and can be
-- resumed deliberately after automatic discovery is re-enabled.
UPDATE discovery_runs
   SET status='paused',
       error='Paused by safety migration 0014: unattended source discovery is disabled.'
 WHERE status IN ('queued','running');

UPDATE ingestion_jobs
   SET state='paused',
       lease_owner=NULL,
       lease_expires_at=NULL,
       updated_at=datetime('now'),
       last_error=COALESCE(last_error, 'Paused by safety migration 0014: previously discovered candidate job.')
 WHERE candidate_id IS NOT NULL
   AND state IN ('queued','running','retry_scheduled');

INSERT INTO acquisition_settings (key, value, updated_at)
VALUES ('cloudflare_crawler_enabled', '0', datetime('now'))
ON CONFLICT(key) DO UPDATE SET value='0', updated_at=datetime('now');
