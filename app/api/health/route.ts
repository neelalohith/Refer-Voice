import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [facilityCount, referralCount] = await Promise.all([
      prisma.facility.count(),
      prisma.referral.count(),
    ]);

    return NextResponse.json({
      ok: true,
      dbConnected: true,
      extractionMode: 'rules',
      facilityCount,
      referralCount,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database connection failed';
    return NextResponse.json(
      {
        ok: false,
        dbConnected: false,
        extractionMode: 'rules',
        error: `PostgreSQL unavailable: ${message}`,
      },
      { status: 503 }
    );
  }
}
