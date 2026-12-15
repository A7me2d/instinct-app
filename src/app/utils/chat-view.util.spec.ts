import { describe, expect, it } from 'vitest';
import { ChatMessage } from '../models/chat-message.model';
import { MessageItem, buildChatView, dateLabel } from './chat-view.util';

const NOW = new Date(2026, 11, 15, 14, 0, 0);

function at(day: number, hour: number, minute: number): number {
  return Math.floor(new Date(2026, 11, day, hour, minute).getTime() / 1000);
}

function message(id: number, out: boolean, date: number): ChatMessage {
  return { id, out, text: `m${id}`, date, hasMedia: false };
}

describe('buildChatView', () => {
  it('groups same-side messages within five minutes', () => {
    const items = buildChatView(
      [
        message(1, true, at(15, 10, 0)),
        message(2, true, at(15, 10, 3)),
        message(3, true, at(15, 10, 9)),
        message(4, false, at(15, 10, 10)),
      ],
      NOW,
    );
    const rows = items.filter((i): i is MessageItem => i.type === 'message');
    expect(rows.map((r) => [r.groupStart, r.groupEnd])).toEqual([
      [true, false],
      [false, true],
      [true, true],
      [true, true],
    ]);
  });

  it('adds one separator per day', () => {
    const items = buildChatView(
      [message(1, true, at(14, 23, 59)), message(2, true, at(15, 0, 1))],
      NOW,
    );
    expect(items.map((i) => i.type)).toEqual(['date', 'message', 'date', 'message']);
    expect(items[0]).toMatchObject({ label: 'امبارح' });
    expect(items[2]).toMatchObject({ label: 'النهارده' });
  });
});

describe('dateLabel', () => {
  it('shows the year only for other years', () => {
    expect(dateLabel(new Date(2026, 0, 3), NOW)).not.toMatch(/2026|٢٠٢٦/);
    expect(dateLabel(new Date(2025, 0, 3), NOW)).toMatch(/2025|٢٠٢٥/);
  });
});
