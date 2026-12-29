import http, { createServer, type RequestListener, type Server } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { fetchPublicUrl, readTextLimited } from './public-fetch';
import { requestAt } from './request-at';

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function serve(answer: RequestListener): Promise<number> {
  server = createServer(answer);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}
const HERE = [{ address: '127.0.0.1', family: 4 }];
const init = (over: object = {}) => ({
  method: 'GET',
  headers: { 'User-Agent': 'Test' },
  signal: AbortSignal.timeout(2000),
  ...over,
});

describe('requestAt', () => {
  it('goes to the checked address and never looks the name up again', async () => {
    const port = await serve((request, response) => {
      response.setHeader('content-encoding', 'gzip');
      response.end(gzipSync(`${request.headers.host} ${request.headers['user-agent']}`));
    });
    // A name that leads nowhere: only the given address can have answered.
    const response = await requestAt(new URL(`http://shop.invalid:${port}/`), HERE, init());
    expect(await response.text()).toBe(`shop.invalid:${port} Test`);
  });

  it('sends a body, and hands a redirect back', async () => {
    let got = '';
    const port = await serve(async (request, response) => {
      for await (const chunk of request) got += chunk;
      got += ` ${request.method} ${request.headers['content-length']}`;
      response.writeHead(302, { location: '/next' }).end();
    });
    const response = await requestAt(
      new URL(`http://shop.invalid:${port}/`),
      HERE,
      init({ method: 'POST', body: '{"a":"é"}' })
    );
    expect([response.status, response.headers.get('location')]).toEqual([302, '/next']);
    expect(got).toBe('{"a":"é"} POST 10');
  });

  it('ends with the time limit, also in the middle of the answer', async () => {
    const port = await serve((_request, response) => {
      response.writeHead(200);
      response.write('start');
    });
    const url = new URL(`http://shop.invalid:${port}/`);
    const response = await requestAt(url, HERE, init({ signal: AbortSignal.timeout(300) }));
    await expect(response.text()).rejects.toThrow();
  });

  it('can be left after the first part of a large answer', async () => {
    const port = await serve((_request, response) => response.end('x'.repeat(5_000_000)));
    const response = await requestAt(new URL(`http://shop.invalid:${port}/`), HERE, init());
    expect(await readTextLimited(response, 10)).toBe('x'.repeat(10));
  });
});

describe('fetchPublicUrl', () => {
  it('asks nothing of a private address', async () => {
    lookup.mockResolvedValue([{ address: '10.0.0.5', family: 4 }]);
    await expect(fetchPublicUrl('https://inside.example.com/')).rejects.toThrow('private address');
  });

  it('checks the address of every redirect', async () => {
    let asked = 0;
    const port = await serve((_request, response) => {
      asked += 1;
      response.writeHead(302, { location: 'https://inside.example.com/' }).end();
    });
    const inside = { address: '10.0.0.5', family: 4 };
    lookup.mockImplementation(async (host: string) => [
      host === 'public.example.com' ? { address: '93.184.216.34', family: 4 } : inside,
    ]);
    // The first address answers from here; that it is the checked one is tested above.
    vi.spyOn(https, 'request').mockImplementation(((_url: URL, _options: object, done: never) =>
      http.request({ host: '127.0.0.1', port }, done)) as never);
    await expect(fetchPublicUrl('https://public.example.com/')).rejects.toThrow('private address');
    expect(asked).toBe(1);
  });
});
