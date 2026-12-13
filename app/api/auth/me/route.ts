import { NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { PHI_SECURITY_HEADERS } from '@/lib/privacy';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getServerSession();
  return NextResponse.json({ user }, { headers: PHI_SECURITY_HEADERS });
}
