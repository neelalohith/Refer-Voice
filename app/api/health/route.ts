import { NextResponse } from 'next/server';
import { getAiTriageConfig } from '@/lib/ai-triage';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ai = getAiTriageConfig();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [facilityCount, referralCount] = await Promise.all([
      prisma.facility.count(),
      prisma.referral.count(),
    ]);

    return NextResponse.json({
      ok: true,
      dbConnected: true,
      extractionMode: ai.configured ? `${ai.provider}:${ai.model}` : 'fallback',
      aiTriageConfigured: ai.configured,
      facilityCount,
      referralCount,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database connection failed';
    return NextResponse.json(
      {
        ok: false,
        dbConnected: false,
        extractionMode: ai.configured ? `${ai.provider}:${ai.model}` : 'fallback',
        aiTriageConfigured: ai.configured,
        error: `PostgreSQL unavailable: ${message}`,
      },
      { status: 503 }
    );
  }
}
