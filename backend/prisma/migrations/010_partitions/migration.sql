-- Partition cliff fix: 001 created only events_2026_09, so every insert
-- outside September 2026 failed with "no partition of relation events".
-- A missing partition must NEVER break ingestion — ensure partitions exist
-- for a wide window now, and the retention worker maintains current + next
-- months on every run (RetentionService.ensurePartitions).

CREATE OR REPLACE FUNCTION ensure_event_partition(month timestamptz)
RETURNS void AS $$
DECLARE
  start_date date := date_trunc('month', month)::date;
  end_date date := (date_trunc('month', month) + interval '1 month')::date;
  part_name text := 'events_' || to_char(start_date, 'YYYY_MM');
BEGIN
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I PARTITION OF events FOR VALUES FROM (%L) TO (%L)',
    part_name, start_date, end_date
  );
END;
$$ LANGUAGE plpgsql;

-- Backfill a wide window: two years back, three years forward.
DO $$
DECLARE
  m timestamptz := date_trunc('month', NOW() - interval '2 years');
  stop timestamptz := date_trunc('month', NOW() + interval '3 years');
BEGIN
  WHILE m <= stop LOOP
    PERFORM ensure_event_partition(m);
    m := m + interval '1 month';
  END LOOP;
END
$$;
