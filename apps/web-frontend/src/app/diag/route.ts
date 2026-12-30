import { NextResponse } from 'next/server';

// Route de diagnostic temporaire : vérifie, depuis les serveurs Vercel,
// quelles adresses du backend répondent (et comment). À supprimer ensuite.
export const dynamic = 'force-dynamic';

const CANDIDATES = [
  'https://buslive-web-backend.vercel.app/api/v1/health/live',
  'https://buslive-web-backend.vercel.app/api/v1/network/lines',
  'https://buslive-web-backend-alpha-pixel-projects.vercel.app/api/v1/health/live',
];

export async function GET() {
  const results = await Promise.all(
    CANDIDATES.map(async (url) => {
      try {
        const res = await fetch(url, { redirect: 'manual', cache: 'no-store' });
        const text = await res.text();
        return {
          url,
          status: res.status,
          location: res.headers.get('location'),
          contentType: res.headers.get('content-type'),
          body: text.slice(0, 4000),
        };
      } catch (e) {
        return { url, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
      }
    }),
  );

  return NextResponse.json({
    backendUrl: process.env.BACKEND_URL ?? null,
    nodeEnv: process.env.NODE_ENV,
    vercelUrl: process.env.VERCEL_URL ?? null,
    results,
  });
}
