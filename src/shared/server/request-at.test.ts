import { createServer, type Server } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestAt } from './request-at';

vi.mock('server-only', () => ({}));

let server: Server | undefined;
afterEach(() => server?.close());

/** Asks a server on this computer that sends exactly these bytes. */
async function answerOf(head: string[], body: Uint8Array = new Uint8Array()) {
  server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', () => {
      socket.write(`${head.join('\r\n')}\r\n\r\n`);
      socket.end(body);
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return requestAt(new URL(`http://shop.example:${port}/`), [{ address: '127.0.0.1', family: 4 }], {
    method: 'GET',
    headers: {},
    signal: AbortSignal.timeout(3_000),
  });
}
const packed = (encoding: string) => ['HTTP/1.1 200 OK', `Content-Encoding: ${encoding}`];

describe('requestAt', () => {
  it('goes to the given address', async () => {
    const response = await answerOf(['HTTP/1.1 200 OK'], Buffer.from('hello'));
    expect(await response.text()).toBe('hello');
  });

  it('ends when the server wants to switch protocols', async () => {
    await expect(
      answerOf(['HTTP/1.1 101 Switching Protocols', 'Connection: Upgrade', 'Upgrade: x'])
    ).rejects.toThrow('Closed without an answer');
  });

  it('reads packed answers, also without their last bytes and empty ones', async () => {
    const whole = gzipSync('hello '.repeat(200));
    expect(await (await answerOf(packed('gzip'), whole)).text()).toHaveLength(1200);
    server?.close();
    expect(await (await answerOf(packed('x-gzip'), whole.subarray(0, -8))).text()).toHaveLength(
      1200
    );
    server?.close();
    expect(await (await answerOf(packed('gzip'))).text()).toBe('');
  });

  it('refuses a packing it did not ask for', async () => {
    await expect(answerOf(packed('deflate'), Buffer.from('x'))).rejects.toThrow('deflate');
  });
});
