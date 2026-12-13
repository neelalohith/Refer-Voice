-- Safe additive spatial support for PostgreSQL 16 + PostGIS.
-- Apply only after enabling the PostGIS extension and restoring the existing database.
ALTER TABLE "Facility"
  ADD COLUMN IF NOT EXISTS "location" geography(Point, 4326);

UPDATE "Facility"
SET "location" = ST_SetSRID(ST_MakePoint("lon", "lat"), 4326)::geography
WHERE "lat" BETWEEN -90 AND 90
  AND "lon" BETWEEN -180 AND 180
  AND (
    "location" IS NULL
    OR ST_X("location"::geometry) IS DISTINCT FROM "lon"
    OR ST_Y("location"::geometry) IS DISTINCT FROM "lat"
  );

UPDATE "Facility"
SET "location" = NULL
WHERE NOT ("lat" BETWEEN -90 AND 90 AND "lon" BETWEEN -180 AND 180);

CREATE OR REPLACE FUNCTION refervoice_sync_facility_location()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."lat" BETWEEN -90 AND 90 AND NEW."lon" BETWEEN -180 AND 180 THEN
    NEW."location" := ST_SetSRID(ST_MakePoint(NEW."lon", NEW."lat"), 4326)::geography;
  ELSE
    NEW."location" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refervoice_facility_location_sync ON "Facility";
CREATE TRIGGER refervoice_facility_location_sync
BEFORE INSERT OR UPDATE OF "lat", "lon" ON "Facility"
FOR EACH ROW
EXECUTE FUNCTION refervoice_sync_facility_location();

CREATE INDEX IF NOT EXISTS "Facility_location_gist"
  ON "Facility" USING GIST ("location");

ANALYZE "Facility";
