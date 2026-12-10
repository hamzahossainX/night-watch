import { handleDecide } from '../src/handler';

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  let r;
  try {
    r = await handleDecide(raw);
  } catch (e) {
    console.error(e);
    r = { status: 500, body: { error: 'INTERNAL' } };
  }
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
}
