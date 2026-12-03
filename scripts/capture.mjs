import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { captureSnapshot } from '../lib/sources.mjs';

try {
  const { values } = parseArgs({ options: { pool: { type: 'string' }, out: { type: 'string' } } });
  const output = values.out ?? fileURLToPath(new URL('../web/data/snapshot.json', import.meta.url));
  const snapshot = await captureSnapshot({
    apiKey: process.env.COINGECKO_API_KEY?.trim(),
    address: values.pool,
    rpc: process.env.SOLANA_RPC_URL || undefined,
  });
  await mkdir(dirname(output), { recursive: true });
  const temporary = `${output}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  await rename(temporary, output);
  const scanned = snapshot.pools.filter(pool => pool.status !== 'unavailable').length;
  const scored = snapshot.pools.filter(pool => pool.metrics.score !== null).length;
  const mintCount = snapshot.pools.filter(pool => pool.mint).length;
  const partial = snapshot.pools.filter(pool => pool.status === 'partial').length;
  console.log(`${scanned}/${snapshot.pools.length} pools fetched; ${scored} scored; ${partial} partial windows; ${mintCount} mint accounts at slot ${snapshot.rpcSlot ?? 'unavailable'}.`);
  console.log(`Observed ${snapshot.asOf}. Saved ${output}`);
} catch (error) {
  console.error(`Capture failed: ${error.message}`);
  process.exitCode = 1;
}
