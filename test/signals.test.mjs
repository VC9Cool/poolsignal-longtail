import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeTrades } from '../lib/signals.mjs';

const wallet = 'B'.repeat(40);
const start = Date.parse('2026-12-03T10:00:00Z');

function trade(index, options = {}) {
  return { id: String(index), attributes: {
    block_timestamp: new Date(start + index * 45_000).toISOString(),
    tx_hash: `signature-${index}`,
    tx_from_address: wallet,
    kind: index % 2 ? 'sell' : 'buy',
    volume_in_usd: '100',
    ...options,
  } };
}

test('returns complete attribution and pairs each observed swap only once', () => {
  const rows = Array.from({ length: 20 }, (_, index) => trade(index));
  const result = analyzeTrades([...rows.reverse(), rows[0]]);
  assert.equal(result.tradeCount, 20);
  assert.equal(result.walletCount, 1);
  assert.equal(result.pairCount, 10);
  assert.equal(result.reversalShare, 1);
  assert.equal(result.score, 100);
  assert.equal(result.activity.reduce((volume, bar) => volume + bar.buy + bar.sell, 0), 2000);
});

test('leaves score unavailable when wallet attribution or trade count is insufficient', () => {
  assert.equal(analyzeTrades(Array.from({ length: 19 }, (_, index) => trade(index))).score, null);
  const rows = Array.from({ length: 25 }, (_, index) => trade(index, {
    tx_from_address: index < 20 ? wallet : null,
    volume_in_usd: index < 20 ? '100' : '150',
  }));
  const result = analyzeTrades(rows);
  assert.equal(result.tradeCount, 25);
  assert.equal(result.attributedCount, 20);
  assert.equal(result.score, null);
  assert.equal(analyzeTrades([]).topThreeShare, null);
});

test('counts reversals on different transactions with comparable size within five minutes', () => {
  const result = analyzeTrades([
    trade(0), trade(1, { tx_hash: 'signature-0' }),
    trade(2, { volume_in_usd: '250' }),
    trade(11, { volume_in_usd: '250' }),
    trade(12, { volume_in_usd: '200' }),
  ]);
  assert.equal(result.pairCount, 1);
  assert.equal(result.examples[0].usd, 450);
  assert.equal(result.examples[0].elapsedSeconds, 45);
});

test('uses the stated window and keeps partial windows unscored', () => {
  const rows = Array.from({ length: 40 }, (_, index) => trade(index));
  const window = { windowStart: start + 5 * 45_000, windowEnd: start + 24 * 45_000 };
  const full = analyzeTrades(rows, window);
  assert.equal(full.tradeCount, 20);
  assert.equal(full.score, 100);
  assert.equal(full.activity[0].time, new Date(window.windowStart).toISOString());
  const partial = analyzeTrades(rows, { ...window, partial: true });
  assert.equal(partial.tradeCount, 20);
  assert.equal(partial.score, null);
});
