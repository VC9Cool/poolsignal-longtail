export const rules = Object.freeze({
  minAttributedTrades: 20,
  minAttributedShare: 0.8,
  reversalMinutes: 5,
  maxSizeDifference: 0.25,
  concentrationWeight: 0.6,
  reversalWeight: 0.4,
});

const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(value) {
  return typeof value === 'string' && addressPattern.test(value);
}

export function usableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeTrades(rows) {
  const trades = new Map();
  for (const row of rows) {
    const trade = row.attributes ?? row;
    const time = Date.parse(trade.block_timestamp);
    const usd = usableNumber(trade.volume_in_usd);
    const side = trade.kind;
    if (!Number.isFinite(time) || usd === null || usd <= 0 || !['buy', 'sell'].includes(side)) {
      continue;
    }
    const wallet = isSolanaAddress(trade.tx_from_address) ? trade.tx_from_address : null;
    const signature = typeof trade.tx_hash === 'string' ? trade.tx_hash : null;
    const key = row.id ?? [signature, time, usd, side, wallet].join('/');
    if (!trades.has(key)) trades.set(key, { time, usd, side, wallet, signature });
  }
  return [...trades.values()].sort((a, b) => a.time - b.time);
}

function chartBuckets(trades, windowStart, windowEnd) {
  if (!trades.length) return [];
  const start = windowStart ?? trades[0].time;
  const end = windowEnd ?? trades.at(-1).time;
  const width = Math.max(60_000, Math.ceil((end - start + 1) / 16));
  const count = Math.floor((end - start) / width) + 1;
  const bars = Array.from({ length: count }, (_, index) => ({
    time: new Date(start + index * width).toISOString(), buy: 0, sell: 0,
  }));
  for (const trade of trades) bars[Math.floor((trade.time - start) / width)][trade.side] += trade.usd;
  return bars;
}

export function analyzeTrades(rows, { windowStart, windowEnd, partial = false } = {}) {
  const trades = normalizeTrades(rows).filter(trade =>
    (windowStart === undefined || trade.time >= windowStart) &&
    (windowEnd === undefined || trade.time <= windowEnd),
  );
  const wallets = new Map();
  const previous = new Map();
  const pairs = [];
  let total = 0;
  let attributed = 0;
  let tagged = 0;
  let pairedUsd = 0;

  for (const trade of trades) {
    total += trade.usd;
    if (!trade.wallet) continue;

    attributed += trade.usd;
    tagged += 1;
    const wallet = wallets.get(trade.wallet) ?? { address: trade.wallet, usd: 0, trades: 0 };
    wallet.usd += trade.usd;
    wallet.trades += 1;
    wallets.set(trade.wallet, wallet);

    const last = previous.get(trade.wallet);
    const recent = last && trade.time - last.time <= rules.reversalMinutes * 60_000;
    const similar = recent && Math.abs(last.usd - trade.usd) / Math.max(last.usd, trade.usd) <= rules.maxSizeDifference;
    const separate = similar && last.signature && trade.signature && last.signature !== trade.signature;
    if (separate && last.side !== trade.side) {
      const usd = last.usd + trade.usd;
      pairedUsd += usd;
      pairs.push({ address: trade.wallet, elapsedSeconds: (trade.time - last.time) / 1000, usd });
      previous.delete(trade.wallet);
    } else {
      previous.set(trade.wallet, trade);
    }
  }

  const top = [...wallets.values()].sort((a, b) => b.usd - a.usd).slice(0, 3);
  const attributedShare = total ? attributed / total : null;
  const topThreeShare = attributed ? top.reduce((sum, wallet) => sum + wallet.usd, 0) / attributed : null;
  const reversalShare = attributed ? pairedUsd / attributed : null;
  const sufficient = !partial && tagged >= rules.minAttributedTrades && attributedShare >= rules.minAttributedShare;
  const score = sufficient
    ? Math.round(100 * (rules.concentrationWeight * topThreeShare + rules.reversalWeight * reversalShare))
    : null;

  return {
    score,
    tradeCount: trades.length,
    attributedCount: tagged,
    attributedShare,
    walletCount: wallets.size,
    notionalUsd: total,
    topThreeShare,
    reversalShare,
    pairCount: pairs.length,
    topWallets: top.map(wallet => ({ ...wallet, share: wallet.usd / attributed })),
    examples: pairs.sort((a, b) => b.usd - a.usd).slice(0, 2),
    firstTrade: trades.length ? new Date(trades[0].time).toISOString() : null,
    lastTrade: trades.length ? new Date(trades.at(-1).time).toISOString() : null,
    activity: chartBuckets(trades, windowStart, windowEnd),
  };
}
