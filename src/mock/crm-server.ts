import { createServer, type Server } from 'node:http';

interface Contact {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  tags: string[];
  orders: string[];
  last_order: unknown;
}

export interface MockCrm {
  server: Server;
  contacts: Map<string, Contact>;
  setDown(down: boolean): void;
  close(): Promise<void>;
}

/**
 * Tiny stand-in for a CRM REST API (no real service involved).
 *   POST /contacts/upsert   (Bearer token) upsert by email
 *   GET  /contacts          list contacts
 *   POST /__control         {"down": true|false}  simulate an outage (503 on upsert)
 *   GET  /health
 */
export function startMockCrm(port: number, token = 'demo-crm-token'): Promise<MockCrm> {
  const contacts = new Map<string, Contact>();
  let down = false;
  let seq = 0;

  const server = createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const url = req.url ?? '/';
      if (req.method === 'GET' && url === '/health') return send(200, { ok: true, down });
      if (req.method === 'GET' && url === '/contacts') return send(200, [...contacts.values()]);
      if (req.method === 'POST' && url === '/__control') {
        down = Boolean((JSON.parse(raw || '{}') as { down?: boolean }).down);
        return send(200, { down });
      }
      if (req.method === 'POST' && url === '/contacts/upsert') {
        if (down) return send(503, { error: 'service unavailable' });
        if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: 'unauthorized' });
        const body = JSON.parse(raw) as {
          email: string; first_name: string; last_name: string; phone: string | null;
          tags: string[]; last_order: { id: string };
        };
        const existing = contacts.get(body.email);
        if (existing) {
          if (!existing.orders.includes(body.last_order.id)) existing.orders.push(body.last_order.id);
          existing.last_order = body.last_order;
          existing.tags = [...new Set([...existing.tags, ...body.tags])];
          return send(200, { action: 'updated', id: existing.id });
        }
        const c: Contact = {
          id: `crm_${++seq}`, email: body.email, first_name: body.first_name, last_name: body.last_name,
          phone: body.phone, tags: body.tags, orders: [body.last_order.id], last_order: body.last_order,
        };
        contacts.set(body.email, c);
        return send(201, { action: 'created', id: c.id });
      }
      send(404, { error: 'not found' });
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        server,
        contacts,
        setDown: (d) => { down = d; },
        close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }),
      }),
    );
  });
}
