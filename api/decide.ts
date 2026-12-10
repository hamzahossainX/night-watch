import { handleDecide } from '../src/handler';

const json = (status: number, body: any) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
    const raw = await request.text();
    try {
      const r = await handleDecide(raw);
      return json(r.status, r.body);
    } catch (e) {
      console.error(e);
      return json(500, { error: 'INTERNAL' });
    }
  },
};
