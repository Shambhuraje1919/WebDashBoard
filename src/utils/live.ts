// Live sync: the server pushes the name of every changed collection; this screen reloads what it needs.
// Changes made on another phone or computer show here within ~0.2 s, no reload needed.
import { getToken, refreshData, refreshShop, refreshProfile, refreshGalla } from './api';
import { useStore } from './store';

let es: EventSource | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let pending = new Set<string>();
let opened = false;

function flush() {
  timer = null;
  const changed = pending;
  pending = new Set();
  // Schemes, products, prices, shops, suppliers, settings, targets -> catalog + schemes (one request pair).
  const SHOP = ['moves', 'khata', 'claims', 'shop_info', 'profile'];
  if ([...changed].some(c => c.startsWith('galla_') || c === 'all')) refreshGalla().catch(() => {});
  const GALLA = ['galla_days', 'galla_entries'];
  if (changed.has('profile') || changed.has('all')) refreshProfile().catch(() => {});
  if ([...changed].some(c => c !== 'pos' && c !== 'seed_flags' && !SHOP.includes(c) && !GALLA.includes(c))) refreshData().catch(() => {});
  if ([...changed].some(c => SHOP.includes(c) || c === 'pos' || c === 'all')) refreshShop().catch(() => {});
  if (changed.has('pos') || changed.has('target_counts')) useStore.getState().bumpPOSaved();
}

export function startLive() {
  if (es) return;
  const t = getToken();
  es = new EventSource(`/api/events${t ? `?t=${t}` : ''}`);
  es.onopen = () => {
    // After a drop (network, server restart, phone sleep) catch up on anything missed.
    if (opened) { pending.add('all'); pending.add('pos'); flush(); }
    opened = true;
  };
  es.onmessage = e => {
    pending.add(e.data);
    if (!timer) timer = setTimeout(flush, 150); // a burst of writes -> one refresh
  };
}

export function stopLive() {
  es?.close();
  es = null;
  opened = false;
}
