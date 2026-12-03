import test from 'node:test';
import assert from 'node:assert/strict';
import { captureSnapshot } from '../lib/sources.mjs';

test('keeps newly launched pools visible and unscored even when the trade history is exhausted', async context => {
  const now = Date.now();
  const pool = (address, createdAt) => ({ attributes: {
    address, name: 'Base / Quote', pool_created_at: new Date(createdAt).toISOString(),
  } });
  const established = pool('A'.repeat(40), now - 60 * 60_000);
  const young = pool('B'.repeat(40), now - 90_000);
  const trades = Array.from({ length: 20 }, (_, index) => ({ id: String(index), attributes: {
    block_timestamp: new Date(now - 60_000 + index * 1000).toISOString(),
    tx_from_address: 'C'.repeat(40),
    tx_hash: `signature-${index}`,
    kind: index % 2 ? 'sell' : 'buy',
    volume_in_usd: '100',
  } }));

  context.mock.method(globalThis, 'fetch', async url => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/trending_pools')) return Response.json({ data: [established] });
    if (pathname.endsWith('/new_pools')) return Response.json({ data: [young] });
    assert.ok(pathname.endsWith('/trades'));
    return Response.json({ data: trades, meta: { next_cursor: null } });
  });

  const snapshot = await captureSnapshot({ apiKey: 'test' });
  assert.deepEqual(snapshot.pools.map(pool => [pool.status, pool.metrics.tradeCount, pool.metrics.score]), [
    ['ok', 20, 100],
    ['age-gap', 20, null],
  ]);
});
