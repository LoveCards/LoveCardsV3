import { dedupeByStableId } from '../../services/community-service.js';

function compareMessageId(left, right) {
  const a = String(left.id ?? '');
  const b = String(right.id ?? '');
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
  return Number(left.id || 0) - Number(right.id || 0);
}

function ordered(items) {
  return dedupeByStableId(items).sort(compareMessageId);
}

/** 最新页刷新时仅保留与新页连续的已读历史，避免无重叠窗口之间出现未加载缺口。 */
export function reconcileLatestMessagePage(current, page) {
  const latest = { ...page, items: ordered(page.items), loadedOlder: false };
  if (!page.hasMore || !latest.items.length || !current?.items?.length) return latest;
  const newestIds = new Set(latest.items.map((item) => String(item.id)));
  if (!current.items.some((item) => newestIds.has(String(item.id)))) return latest;

  const older = current.items.filter((item) => compareMessageId(item, latest.items[0]) < 0);
  if (!older.length) return latest;
  return {
    ...latest,
    items: ordered([...latest.items, ...older]),
    nextCursor: current.nextCursor,
    hasMore: current.hasMore,
    loadedOlder: current.loadedOlder,
  };
}

/** 服务端游标始终原样使用；重复记录保留已刷新过的副本。 */
export function prependMessagePage(current, page, requestedCursor) {
  if (current.nextCursor !== requestedCursor) return current;
  return { ...current, ...page, items: ordered([...current.items, ...page.items]), loadedOlder: true };
}
