/**
 * @file /api/piano/health 경로의 GET 요청 처리.
 * 피아노 변환 백엔드 서버가 응답하는지 확인합니다.
 * 서버가 닫혀 있으면 프론트에서 녹음 대신 피아노 건반을 먼저 보여줍니다.
 */
import { NextResponse } from 'next/server';

const BACKEND_URL = process.env.ASYNC_BACKEND_API_URL;

/** 백엔드 응답을 기다리는 최대 시간 */
const TIMEOUT_MS = 3000;

/** 앞단 프록시(게이트웨이)는 살아 있지만 백엔드가 죽었을 때 돌아오는 상태 코드 */
const GATEWAY_ERROR_STATUSES = new Set([502, 503, 504]);

export const dynamic = 'force-dynamic';

const respond = (online) =>
  NextResponse.json({ online }, { headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  if (!BACKEND_URL) {
    console.error('[API/piano/health] Error: ASYNC_BACKEND_API_URL environment variable is not set.');
    return respond(false);
  }

  try {
    const response = await fetch(BACKEND_URL, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 본문은 필요 없으므로 바로 닫는다
    await response.body?.cancel();

    // 404/405 등이라도 응답이 왔다면 서버는 살아 있는 것
    return respond(!GATEWAY_ERROR_STATUSES.has(response.status));
  } catch (error) {
    console.warn(`[API/piano/health] Backend unreachable: ${error.message}`);
    return respond(false);
  }
}
