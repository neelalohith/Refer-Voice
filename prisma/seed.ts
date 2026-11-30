import { prisma } from '../lib/prisma';
import { syncOsmFacilitiesToDb } from '../lib/osm-sync';

async function main() {
  const queryArg = process.argv[2] || process.env.OSM_SYNC_QUERY || '';
  if (!queryArg.trim()) {
    console.log(
      'No static seed data is used. Pass a real city/district to sync live from OpenStreetMap (e.g., `npx tsx prisma/seed.ts "Bengaluru"`), or sync via GPS in the web UI.'
    );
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
    console.error('OpenStreetMap live sync failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
