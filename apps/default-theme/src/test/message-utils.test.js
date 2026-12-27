import { describe, expect, it } from 'vitest';
import {
  conversationPreviewOf,
  conversationTimeOf,
  conversationUnreadCountOf,
  conversationUnreadTotalOf,
  formatMessageTime,
  parseMessageDate,
  reportableMessageId,
} from '../pages/community/message-utils.js';

describe('private message report eligibility', () => {
  const recipient = '123456789012';
  const incoming = { id: 42, sender_uid: '210987654321' };

  it('uses the incoming message server ID without rounding digit strings', () => {
    expect(reportableMessageId(incoming, recipient)).toBe('42');
    expect(reportableMessageId({ ...incoming, id: '9007199254740993' }, recipient)).toBe('9007199254740993');
  });

  it('excludes own, unresolved, sending, and failed messages', () => {
    expect(reportableMessageId({ ...incoming, sender_uid: recipient }, recipient)).toBeNull();
    expect(reportableMessageId({ ...incoming, sender_uid: null }, recipient)).toBeNull();
    expect(reportableMessageId(incoming, null)).toBeNull();
    for (const status of ['sending', 'failed']) {
      expect(reportableMessageId({ ...incoming, status }, recipient)).toBeNull();
    }
    for (const id of [undefined, 0, -1, 1.5, 'local-id', '1e3', Number.MAX_SAFE_INTEGER + 1]) {
      expect(reportableMessageId({ ...incoming, id }, recipient)).toBeNull();
    }
  });
});

describe('message time presentation', () => {
  const now = new Date(2026, 7, 23, 12);

  it('uses compact relative labels for recent messages', () => {
    expect(formatMessageTime(new Date(2026, 7, 23, 11, 59, 40), now)).toBe('刚刚');
    expect(formatMessageTime(new Date(2026, 7, 23, 11, 32), now)).toBe('28 分钟前');
    expect(formatMessageTime(new Date(2026, 7, 23, 9), now)).toBe('3 小时前');
  });

  it('falls back to localized absolute time and handles invalid input', () => {
    expect(formatMessageTime(new Date(2026, 7, 22, 10, 5), now)).toContain('昨天');
    expect(formatMessageTime('not-a-date', now)).toBe('时间未提供');
    expect(formatMessageTime('2026-08-23T11:00:00+08:00', 'not-a-date')).toBe('时间未提供');
  });

  it('uses yesterday only for the previous local calendar day', () => {
    const reference = new Date(2026, 11, 27, 9);
    const previousDay = new Date(2026, 11, 26, 1);
    const twoDaysAgo = new Date(2026, 11, 25, 23);
    expect(formatMessageTime(previousDay, reference)).toBe(`昨天 ${new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(previousDay)}`);
    expect(formatMessageTime(twoDaysAgo, reference)).toBe(new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(twoDaysAgo));
  });

  it('keeps hours relative within the same calendar day, including a 25-hour day', () => {
    const start = new Date(2026, 10, 1, 0, 0);
    const end = new Date(2026, 10, 1, 23, 30);
    const elapsedHours = Math.floor((end.getTime() - start.getTime()) / 3_600_000);
    expect(formatMessageTime(start, end)).toBe(`${elapsedHours} 小时前`);
  });

  it('keeps recent minute labels across midnight', () => {
    expect(formatMessageTime(new Date(2026, 11, 26, 23, 58), new Date(2026, 11, 27, 0, 3))).toBe('5 分钟前');
  });

  it('treats backend SQL timestamps as UTC', () => {
    expect(parseMessageDate('2026-08-23 03:59:40').toISOString()).toBe('2026-08-23T03:59:40.000Z');
  });

  it('prefers the hydrated conversation preview fields and exposes safe fallbacks', () => {
    expect(conversationPreviewOf({ last_message_body: '  好呀，周末见。  ', last_message: '旧摘要' })).toBe('好呀，周末见。');
    expect(conversationPreviewOf({ last_message: '旧摘要' })).toBe('旧摘要');
    expect(conversationPreviewOf({ last_message_id: 18 })).toBe('消息内容暂不可见');
    expect(conversationPreviewOf({})).toBe('还没有消息，发送第一条');
    expect(conversationTimeOf({ last_message_at: '2026-08-23 03:00:00', updated_at: 'later' })).toBe('2026-08-23 03:00:00');
    expect(conversationUnreadCountOf({ unread_count: 3 })).toBe(3);
    expect(conversationUnreadCountOf({ unread_count: -1 })).toBe(0);
    expect(conversationUnreadCountOf({ unread_count: 'not-a-number' })).toBe(0);
    expect(conversationUnreadTotalOf([{ unread_count: 3 }, { unread_count: 2 }, { unread_count: -1 }])).toBe(5);
    expect(conversationUnreadTotalOf(null)).toBe(0);
  });
});
