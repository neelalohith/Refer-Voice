import fs from 'node:fs';
import path from 'node:path';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { syncOsmFacilitiesToDb } from '../lib/osm-sync';

async function loadOsmBaseline(): Promise<number> {
  const baselinePath = path.join(__dirname, 'osm-baseline.json');
  if (!fs.existsSync(baselinePath)) {
    return 0;
  }

  const raw = fs.readFileSync(baselinePath, 'utf8');
  const rows = JSON.parse(raw) as Prisma.FacilityCreateManyInput[];
  if (!Array.isArray(rows) || rows.length === 0) {
    return 0;
  }

  // Idempotent insert: adds missing authentic OSM baseline facilities on fresh databases
  // while never overwriting staff-verified capabilities, capacity updates, or existing rows.
  const result = await prisma.facility.createMany({
    data: rows,
    skipDuplicates: true,
  });

  console.log(
    `OpenStreetMap baseline bootstrap: ${result.count} facilities inserted (${rows.length} total in snapshot).`
  );
  return result.count;
}

async function main() {
  await loadOsmBaseline();

  const queryArg = process.argv[2] || process.env.OSM_SYNC_QUERY || '';
  if (!queryArg.trim()) {
    return;
  }

  console.log(`Fetching live healthcare facilities from OpenStreetMap for "${queryArg}"...`);
  const result = await syncOsmFacilitiesToDb({ query: queryArg, radiusKm: 12 });
  console.log(
    `Synced ${result.syncedCount} live OpenStreetMap facilities (${result.createdCount} created, ${result.updatedCount} updated) around ${result.center.label}.`
  );
}

main()
  .catch((err) => {
    console.error('Database bootstrap failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
