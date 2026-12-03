const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const preciseMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const stamp = new Intl.DateTimeFormat('en-GB', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const shortTime = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const sorts = [
  { label: 'By score', compare: (a, b) => (b.metrics.score ?? -1) - (a.metrics.score ?? -1) },
  { label: 'By volume', compare: (a, b) => (b.volume24h ?? -1) - (a.volume24h ?? -1) },
  { label: 'Newest first', compare: (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) },
];

let snapshot;
let activeAddress = new URLSearchParams(window.location.search).get('pool');
let segment = 'All';
let sort = 0;

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function levelFor(score) {
  if (score === null) return ['unknown', 'Insufficient sample'];
  if (score >= 55) return ['elevated', 'Elevated'];
  if (score >= 35) return ['watch', 'Watch'];
  return ['lower', 'Lower'];
}

function formatAmount(value) {
  if (value === null || value === undefined) return '–';
  return value > 0 && value < 0.01 ? '<$0.01' : money.format(value);
}

function formatShare(value) {
  return value === null || value === undefined ? '–' : pct.format(value);
}

function shortened(address) {
  return address ? `${address.slice(0, 5)}…${address.slice(-4)}` : '–';
}

function hasRollupGap(pool) {
  return typeof pool.volume24h === 'number' &&
    pool.metrics.notionalUsd > pool.volume24h + Math.max(1, pool.volume24h * 0.05);
}

function markToken(node, symbol) {
  const letters = [...(symbol || '?')].slice(0, 2).join('').toUpperCase();
  node.textContent = letters;
  node.dataset.palette = String((letters.codePointAt(0) || 0) % 4);
}

function choosePool(pool, moveToDetail) {
  activeAddress = pool.address;
  window.history.replaceState(null, '', `?pool=${encodeURIComponent(pool.address)}`);
  renderDetail(pool);
  for (const row of $('pool-list').children) {
    if (row.dataset.address) row.setAttribute('aria-pressed', String(row.dataset.address === activeAddress));
  }
  if (moveToDetail && window.matchMedia('(max-width: 840px)').matches) {
    $('details').scrollIntoView({ block: 'start', behavior: 'auto' });
  }
}

function renderList() {
  if (!snapshot) return;
  const query = $('pool-search').value.trim().toLowerCase();
  const view = snapshot.pools.filter(pool => {
    const matchesGroup = segment === 'All' || pool.segment === segment;
    const matchesQuery = !query || `${pool.name} ${pool.address} ${pool.venue}`.toLowerCase().includes(query);
    return matchesGroup && matchesQuery;
  }).sort(sorts[sort].compare);
  const list = $('pool-list');
  list.replaceChildren();
  $('visible-count').textContent = `${view.length} of ${snapshot.pools.length} pools`;
  if (!view.length) {
    list.append(element('p', 'empty', 'No pools match this search. Try a different token, address or view.'));
    return;
  }
  for (const pool of view) {
    const row = element('button', 'pool-row list-grid');
    row.type = 'button';
    row.dataset.address = pool.address;
    row.setAttribute('aria-label', `${pool.name} on ${pool.venue}, pool ${shortened(pool.address)}`);
    row.setAttribute('aria-pressed', String(pool.address === activeAddress));
    const main = element('span', 'pool-main');
    const mark = element('span', 'token-mark');
    mark.setAttribute('aria-hidden', 'true');
    markToken(mark, pool.baseSymbol);
    const names = element('span', 'pool-names');
    names.append(element('strong', '', pool.name), element('small', '', `${pool.venue} · ${shortened(pool.address)}`));
    main.append(mark, names);
    const score = element('span', 'list-score', pool.metrics.score ?? '–');
    score.dataset.level = levelFor(pool.metrics.score)[0];
    const volume = element('span', 'list-volume', formatAmount(pool.volume24h));
    if (hasRollupGap(pool)) {
      volume.dataset.rollup = 'outdated';
      volume.title = 'Reported 24h volume is below observed sample volume.';
    }
    row.append(main, volume, score);
    row.addEventListener('click', () => choosePool(pool, true));
    list.append(row);
  }
  const selected = view.find(pool => pool.address === activeAddress) ?? view[0];
  choosePool(selected, false);
}

function renderChart(metrics) {
  const chart = $('activity-chart');
  const activity = metrics.activity;
  chart.replaceChildren();
  const start = snapshot.windowStart ?? metrics.firstTrade;
  const end = snapshot.windowStart ? snapshot.asOf : metrics.lastTrade;
  $('first-time').textContent = start ? `${shortTime.format(new Date(start))} UTC` : '–';
  $('last-time').textContent = end ? `${shortTime.format(new Date(end))} UTC` : '–';
  const max = Math.max(0, ...activity.flatMap(bar => [bar.buy, bar.sell]));
  $('axis-top').textContent = max ? formatAmount(max) : '–';
  $('axis-bottom').textContent = max ? `−${formatAmount(max)}` : '–';
  if (!max) {
    chart.append(element('span', 'chart-placeholder', 'No sampled trading activity'));
    return;
  }
  chart.setAttribute('aria-label', `${metrics.tradeCount} sampled swaps from ${$('first-time').textContent} to ${$('last-time').textContent}`);
  for (const bar of activity) {
    const bucket = element('div', 'bucket');
    const buy = element('span', 'chart-buy');
    const sell = element('span', 'chart-sell');
    buy.style.height = `${100 * bar.buy / max}%`;
    sell.style.height = `${100 * bar.sell / max}%`;
    bucket.title = `${shortTime.format(new Date(bar.time))} UTC · Buy ${preciseMoney.format(bar.buy)} · Sell ${preciseMoney.format(bar.sell)}`;
    bucket.append(buy, sell);
    chart.append(bucket);
  }
}

function renderWallets(metrics) {
  const list = $('wallet-list');
  list.replaceChildren();
  for (const wallet of metrics.topWallets) {
    const row = element('li');
    const link = element('a', 'address', shortened(wallet.address));
    link.href = `https://solscan.io/account/${encodeURIComponent(wallet.address)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = wallet.address;
    row.append(link, element('span', '', `${formatShare(wallet.share)} · ${wallet.trades} ${wallet.trades === 1 ? 'swap' : 'swaps'}`));
    list.append(row);
  }
  if (!list.children.length) list.append(element('li', '', 'No attributed addresses in this sample.'));
}

function setAuthority(id, value) {
  const node = $(id);
  node.textContent = value === undefined ? 'Unavailable' : value === null ? 'Revoked' : 'Active';
  node.dataset.active = value === undefined ? '' : String(value !== null);
  node.title = value || '';
}

function renderDetail(pool) {
  const { metrics } = pool;
  const [level, levelLabel] = levelFor(metrics.score);
  $('pool-title').textContent = pool.name;
  markToken($('token-mark'), pool.baseSymbol);
  $('pool-venue').textContent = `${pool.venue} · ${pool.segment}`;
  $('pool-address').textContent = shortened(pool.address);
  $('pool-address').title = pool.address;
  $('copy-address').disabled = false;
  $('solscan-link').href = `https://solscan.io/account/${encodeURIComponent(pool.address)}`;
  $('detail-score').textContent = metrics.score ?? '–';
  const availability = { unavailable: 'Trade data unavailable', partial: 'Partial window', 'age-gap': 'Pool history too short' };
  $('detail-level').textContent = availability[pool.status] ?? levelLabel;
  $('detail-level').dataset.level = level;
  $('score-fill').style.width = `${metrics.score ?? 0}%`;
  const window = snapshot.windowMinutes ? `${snapshot.windowMinutes} min window · ` : '';
  const coverage = `${window}${metrics.tradeCount} swaps · ${metrics.walletCount} addresses · ${formatShare(metrics.attributedShare)} attributed volume`;
  const sampleText = {
    unavailable: 'CoinGecko did not return a trade sample.',
    'age-gap': `${coverage}. A score requires evidence that the pool existed at the start of the window.`,
  };
  $('sample-caption').textContent = sampleText[pool.status] ?? coverage;
  $('rollup-note').hidden = !hasRollupGap(pool);
  $('rollup-note').textContent = hasRollupGap(pool)
    ? `The ${formatAmount(pool.volume24h)} reported 24h rollup is below ${formatAmount(metrics.notionalUsd)} observed in the sample. The feeds update independently.`
    : '';
  $('top-share').textContent = formatShare(metrics.topThreeShare);
  $('flip-share').textContent = formatShare(metrics.reversalShare);
  $('flip-count').textContent = `${metrics.pairCount} matched ${metrics.pairCount === 1 ? 'pair' : 'pairs'}`;
  $('liquidity').textContent = formatAmount(pool.liquidityUsd);
  $('market-context').textContent = pool.traders24h > 0 && typeof pool.swaps24h === 'number'
    ? `${(pool.swaps24h / pool.traders24h).toFixed(1)} swaps per trader over 24h`
    : 'Current reserves in USD';
  setAuthority('mint-auth', pool.mint?.mintAuthority);
  setAuthority('freeze-auth', pool.mint?.freezeAuthority);
  const slot = snapshot.rpcSlot ? new Intl.NumberFormat('en-US').format(snapshot.rpcSlot) : 'unavailable';
  $('rpc-slot').textContent = pool.mint ? `${pool.mint.program} · RPC slot ${slot}` : 'Mint data unavailable from Solana RPC';
  const extensions = pool.mint?.extensions ?? [];
  $('mint-extensions').textContent = extensions.length ? `Extensions · ${extensions.join(', ')}` : '';
  renderChart(metrics);
  renderWallets(metrics);
}

async function copyAddress() {
  try {
    await navigator.clipboard.writeText(activeAddress);
    $('copy-status').textContent = 'Pool address copied.';
    $('copy-address').textContent = 'Copied';
    setTimeout(() => { $('copy-address').textContent = 'Copy address'; }, 1500);
  } catch {
    $('copy-status').textContent = 'Copy failed. Select the full address below.';
    $('pool-address').textContent = activeAddress;
  }
}

$('pool-search').addEventListener('input', renderList);
$('sort-pools').addEventListener('click', () => {
  sort = (sort + 1) % sorts.length;
  $('sort-pools').textContent = sorts[sort].label;
  renderList();
});
document.querySelectorAll('.segment').forEach(button => button.addEventListener('click', () => {
  segment = button.dataset.segment;
  document.querySelectorAll('.segment').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  renderList();
}));
$('copy-address').addEventListener('click', copyAddress);
document.querySelector('nav a[href="#method"]').addEventListener('click', () => {
  document.querySelector('#method details').open = true;
});

try {
  const response = await fetch('./data/snapshot.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error('Snapshot unavailable');
  const data = await response.json();
  if (!Array.isArray(data.pools) || !data.pools.length || !Number.isFinite(Date.parse(data.asOf))) {
    throw new Error('Snapshot has no pool data');
  }
  snapshot = data;
  const observed = new Date(data.asOf);
  const old = Date.now() - observed.getTime() > 24 * 60 * 60 * 1000;
  const status = $('snapshot-status');
  status.dataset.state = old ? 'stale' : 'current';
  status.lastElementChild.textContent = `${old ? 'Archive' : 'Snapshot'} · ${stamp.format(observed)} UTC`;
  $('pool-total').textContent = data.pools.length;
  $('scored-total').textContent = data.pools.filter(pool => pool.metrics.score !== null).length;
  $('mint-total').textContent = data.pools.filter(pool => pool.mint).length;
  renderList();
} catch {
  $('load-error').hidden = false;
  $('load-error').textContent = 'The snapshot could not be opened. Run npm run dev from the repository, or refresh the deployed page.';
  $('snapshot-status').dataset.state = 'error';
  $('snapshot-status').lastElementChild.textContent = 'Snapshot unavailable';
}
