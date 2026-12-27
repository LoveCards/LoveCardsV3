import { describe, expect, it } from 'vitest';
import { prependMessagePage, reconcileLatestMessagePage } from '../pages/community/message-history.js';

const page = (ids, nextCursor, hasMore = Boolean(nextCursor)) => ({ items: ids.map((id) => ({ id, body: String(id) })), nextCursor, hasMore });
const ids = (value) => value.items.map((item) => item.id);

describe('private message cursor history', () => {
  it('sorts the initial descending server page into chronological order', () => {
    const initial = reconcileLatestMessagePage(null, page([5, 4, 3], '3'));
    expect(ids(initial)).toEqual([3, 4, 5]);
    expect(initial).toMatchObject({ nextCursor: '3', hasMore: true, loadedOlder: false });
  });

  it('prepends older pages without duplicates and preserves the server cursor', () => {
    const initial = reconcileLatestMessagePage(null, page([5, 4, 3], '3'));
    const more = prependMessagePage(initial, page([3, 2, 1], '1'), '3');
    expect(ids(more)).toEqual([1, 2, 3, 4, 5]);
    expect(more).toMatchObject({ nextCursor: '1', hasMore: true, loadedOlder: true });
    const complete = prependMessagePage(more, page([], null), '1');
    expect(ids(complete)).toEqual([1, 2, 3, 4, 5]);
    expect(complete).toMatchObject({ nextCursor: null, hasMore: false, loadedOlder: true });
  });

  it('retains older history when a background newest-page refresh overlaps', () => {
    const initial = reconcileLatestMessagePage(null, page([5, 4, 3], '3'));
    const history = prependMessagePage(initial, page([2, 1], null), '3');
    const refreshed = reconcileLatestMessagePage(history, { ...page([6, 5, 4], '4'), items: [{ id: 6 }, { id: 5, body: 'updated' }, { id: 4 }] });
    expect(ids(refreshed)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(refreshed.items.find(({ id }) => id === 5).body).toBe('updated');
    expect(refreshed).toMatchObject({ nextCursor: null, hasMore: false, loadedOlder: true });
  });

  it('uses only the newest page when the server reports the entire conversation', () => {
    const previous = prependMessagePage(reconcileLatestMessagePage(null, page([5, 4, 3], '3')), page([2, 1], null), '3');
    expect(ids(reconcileLatestMessagePage(previous, page([6, 4], null)))).toEqual([4, 6]);
  });

  it('resets an overlapping history boundary on non-overlapping newest data and ignores stale pages', () => {
    const previous = reconcileLatestMessagePage(null, page([5, 4, 3], '3'));
    const fresh = reconcileLatestMessagePage(previous, page([12, 11, 10], '10'));
    expect(ids(fresh)).toEqual([10, 11, 12]);
    expect(fresh.nextCursor).toBe('10');
    expect(prependMessagePage(fresh, page([2, 1], null), '3')).toBe(fresh);
  });

  it('orders large decimal IDs without rounding and does not coerce cursors', () => {
    const initial = reconcileLatestMessagePage(null, page(['9007199254740993', '9007199254740992'], '9007199254740992'));
    expect(ids(initial)).toEqual(['9007199254740992', '9007199254740993']);
    expect(initial.nextCursor).toBe('9007199254740992');
  });
});
