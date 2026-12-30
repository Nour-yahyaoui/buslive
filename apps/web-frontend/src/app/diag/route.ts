import { NextResponse } from 'next/server';

// Route de diagnostic temporaire : vérifie, depuis les serveurs Vercel,
// que l'API répond et que la connexion de démo fonctionne. À supprimer ensuite.
export const dynamic = 'force-dynamic';

const BACKEND = 'https://buslive-web-backend.vercel.app';

export async function GET() {
  const probe = async (label: string, url: string, init?: RequestInit) => {
    try {
      const res = await fetch(url, { cache: 'no-store', ...init });
      const text = await res.text();
      return {
        label,
        url,
        status: res.status,
        contentType: res.headers.get('content-type'),
        body: text.slice(0, 600),
      };
    } catch (e) {
      return { label, url, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    }
  };

  const results = await Promise.all([
    probe('health', `${BACKEND}/api/v1/health/live`),
    probe('lines', `${BACKEND}/api/v1/network/lines`),
    probe('login', `${BACKEND}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://buslive-web.vercel.app' },
      body: JSON.stringify({ email: 'demo@buslive.app', password: 'Demo1234' }),
    }),
    probe('login-page', 'https://buslive-web.vercel.app/login'),
  ]);

  return NextResponse.json({
    backendUrl: process.env.BACKEND_URL ?? null,
    nodeEnv: process.env.NODE_ENV,
    results,
  });
}
