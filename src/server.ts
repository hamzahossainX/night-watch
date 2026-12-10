// Local dev server (same handler as the Vercel function).
import http from 'http';
import { handleDecide } from './handler';

const port = Number(process.env.PORT || 8080);
http.createServer(async (req, res) => {
  const send = (status: number, body: any) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'GET' && req.url?.startsWith('/health')) return send(200, { status: 'ok' });
  if (req.method === 'POST' && req.url?.startsWith('/decide')) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    try {
      const r = await handleDecide(Buffer.concat(chunks).toString('utf8'));
      return send(r.status, r.body);
    } catch (e) {
      console.error(e);
      return send(500, { error: 'INTERNAL' });
    }
  }
  send(404, { error: 'NOT_FOUND' });
}).listen(port, () => console.log(`night-watch on :${port}`));
