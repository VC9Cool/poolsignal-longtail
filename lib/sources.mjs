import { analyzeTrades, isSolanaAddress, rules, usableNumber } from './signals.mjs';

const proOrigin = 'https://pro-api.coingecko.com/api/v3/onchain';
const publicRpc = 'https://api.mainnet-beta.solana.com';
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const token2022Program = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const network = '/networks/solana';
const includeTokens = 'include=base_token,quote_token,dex';
const windowMinutes = 30;
const tradePageLimit = 5;

async function requestJson(url, options, label) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(16_000) });
    } catch {
      if (attempt === 0) continue;
      throw new Error(`${label} is unreachable or timed out.`);
    }
    if (response.ok) return response.json();
    if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
      const seconds = Math.min(4, Math.max(1, Number(response.headers.get('retry-after')) || 1));
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      continue;
    }
    throw new Error(`${label} returned HTTP ${response.status}.`);
  }
}

function coinGeckoClient(apiKey) {
  return path => requestJson(`${proOrigin}${path}`, {
    headers: { accept: 'application/json', 'x-cg-pro-api-key': apiKey },
  }, 'CoinGecko');
}

function toPool(row, included, segment) {
  const attributes = row.attributes ?? {};
  const relationships = row.relationships ?? {};
  const base = included.get(relationships.base_token?.data?.id);
  const quote = included.get(relationships.quote_token?.data?.id);
  const dexId = relationships.dex?.data?.id;
  const dex = included.get(dexId);
  const baseFromId = relationships.base_token?.data?.id?.replace(/^solana_/, '');
  const mint = base?.address ?? baseFromId;
  const baseSymbol = base?.symbol ?? attributes.name?.split('/')[0]?.trim() ?? 'Unknown';
  const quoteSymbol = quote?.symbol ?? attributes.name?.split('/')[1]?.trim() ?? '?';
  const activity = attributes.transactions?.h24;
  const buys = usableNumber(activity?.buys);
  const sells = usableNumber(activity?.sells);
  return {
    address: attributes.address,
    name: `${baseSymbol} / ${quoteSymbol}`,
    baseSymbol,
    quoteSymbol,
    baseMint: isSolanaAddress(mint) ? mint : null,
    venue: dex?.name ?? dexId ?? 'Unknown venue',
    segment,
    createdAt: attributes.pool_created_at ?? null,
    liquidityUsd: usableNumber(attributes.reserve_in_usd),
    volume24h: usableNumber(attributes.volume_usd?.h24),
    swaps24h: buys === null || sells === null ? null : buys + sells,
    traders24h: usableNumber(activity?.unique_traders),
  };
}

function poolsFrom(response, segment) {
  const included = new Map((response.included ?? []).map(item => [item.id, item.attributes]));
  const rows = Array.isArray(response.data) ? response.data : response.data ? [response.data] : [];
  return rows.map(row => toPool(row, included, segment)).filter(pool => isSolanaAddress(pool.address));
}

async function selectPools(cg, address) {
  if (address) return poolsFrom(await cg(`${network}/pools/${address}?${includeTokens}`), 'Requested');

  const [trending, newPools] = await Promise.all([
    cg(`${network}/trending_pools?${includeTokens}&page=1`),
    cg(`${network}/new_pools?${includeTokens}&page=1`),
  ]);
  const hot = poolsFrom(trending, 'Trending').slice(0, 8);
  const seen = new Set(hot.map(pool => pool.address));
  const fresh = poolsFrom(newPools, 'New').filter(pool => !seen.has(pool.address)).slice(0, 4);
  return [...hot, ...fresh];
}

async function mintInfo(pools, rpc) {
  const addresses = [...new Set(pools.map(pool => pool.baseMint).filter(Boolean))];
  if (!addresses.length) return { slot: null, records: new Map() };
  const result = await requestJson(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts',
      params: [addresses, { encoding: 'jsonParsed', commitment: 'confirmed' }],
    }),
  }, 'Solana mainnet RPC');
  if (!Array.isArray(result.result?.value)) throw new Error('Solana RPC supplied no account list.');
  const records = new Map();
  for (const [index, account] of result.result.value.entries()) {
    const parsed = account?.data?.parsed;
    if (parsed?.type !== 'mint' || ![tokenProgram, token2022Program].includes(account.owner)) continue;
    const mint = parsed.info;
    if (!Object.hasOwn(mint, 'mintAuthority') || !Object.hasOwn(mint, 'freezeAuthority')) continue;
    records.set(addresses[index], {
      mintAuthority: mint.mintAuthority,
      freezeAuthority: mint.freezeAuthority,
      program: account.owner === token2022Program ? 'Token-2022' : 'SPL Token',
      extensions: (mint.extensions ?? []).map(extension => extension.extension).filter(Boolean),
    });
  }
  return { slot: result.result.context?.slot ?? null, records };
}

async function samplePool(cg, pool, windowStart, windowEnd) {
  const rows = [];
  const createdAt = Date.parse(pool.createdAt);
  let cursor;
  for (let page = 0; page < tradePageLimit; page += 1) {
    const query = new URLSearchParams({ trading_period: '1d', per_page: '300', include_anomalous: 'true' });
    if (cursor) query.set('cursor', cursor);
    const response = await cg(`${network}/pools/${pool.address}/trades?${query}`);
    if (!Array.isArray(response.data) || !Object.hasOwn(response.meta ?? {}, 'next_cursor')) {
      throw new Error('CoinGecko supplied no cursor-enabled trade collection.');
    }
    rows.push(...response.data);
    const reachedStart = response.data.some(row => Date.parse(row.attributes?.block_timestamp) <= windowStart);
    if (!response.meta.next_cursor || reachedStart) {
      const coversWindow = Number.isFinite(createdAt) ? createdAt <= windowStart : reachedStart;
      return {
        metrics: analyzeTrades(rows, { windowStart, windowEnd, partial: !coversWindow }),
        status: coversWindow ? 'ok' : 'age-gap',
      };
    }
    if (response.meta.next_cursor === cursor) break;
    cursor = response.meta.next_cursor;
  }
  return { metrics: analyzeTrades(rows, { windowStart, windowEnd, partial: true }), status: 'partial' };
}

export async function captureSnapshot({ apiKey, address, rpc = publicRpc }) {
  if (!apiKey) throw new Error('Set COINGECKO_API_KEY to a CoinGecko Analyst or Pro API key.');
  if (address && !isSolanaAddress(address)) throw new Error('Use a Solana trading pool address.');
  const cg = coinGeckoClient(apiKey);
  const candidates = await selectPools(cg, address);
  if (!candidates.length) throw new Error('CoinGecko returned no matching Solana pools.');
  const windowEnd = Date.now();
  const windowStart = windowEnd - windowMinutes * 60_000;

  const mintRequests = mintInfo(candidates, rpc).catch(error => ({
    slot: null, records: new Map(), error: error.message,
  }));
  const trades = await Promise.all(candidates.map(async pool => {
    try {
      return await samplePool(cg, pool, windowStart, windowEnd);
    } catch (error) {
      return { metrics: analyzeTrades([]), status: 'unavailable', error: error.message };
    }
  }));
  if (trades.every(result => result.status === 'unavailable')) {
    throw new Error(`Could not fetch trade samples. ${trades[0].error}`);
  }
  const mints = await mintRequests;

  return {
    version: 1,
    mode: 'live',
    asOf: new Date(windowEnd).toISOString(),
    windowStart: new Date(windowStart).toISOString(),
    windowMinutes,
    tradePageLimit,
    source: 'CoinGecko API',
    chain: 'Solana mainnet',
    rpcSlot: mints.slot,
    rpcStatus: mints.error ? 'unavailable' : 'ok',
    rules,
    pools: candidates.map((candidate, index) => ({
      ...candidate,
      ...trades[index],
      mint: mints.records.get(candidate.baseMint) ?? null,
    })),
  };
}
