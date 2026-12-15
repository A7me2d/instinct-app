import { ChatMessage } from '../models/chat-message.model';
import { RichSegment, parseRichText } from './rich-text.util';

/** Messages from the same side this close together belong to one group. */
export const GROUP_WINDOW_SECONDS = 5 * 60;

export interface DateItem {
  type: 'date';
  key: string;
  label: string;
}

export interface MessageItem {
  type: 'message';
  key: string;
  message: ChatMessage;
  segments: RichSegment[];
  time: string;
  groupStart: boolean;
  groupEnd: boolean;
}

export type ChatItem = DateItem | MessageItem;

const timeFormat = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' });
const dayMonth = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' });
const dayMonthYear = new Intl.DateTimeFormat('ar-EG', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dateLabel(date: Date, now: Date): string {
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) {
    return 'النهارده';
  }
  if (days === 1) {
    return 'امبارح';
  }
  return (date.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(date);
}

/** Turns the flat message list into date separators and grouped, parsed bubbles. */
export function buildChatView(messages: readonly ChatMessage[], now = new Date()): ChatItem[] {
  const items: ChatItem[] = [];

  messages.forEach((message, index) => {
    const date = new Date(message.date * 1000);
    const previous = index > 0 ? messages[index - 1] : undefined;
    const next = messages[index + 1];

    const sameGroup = (a: ChatMessage, b: ChatMessage): boolean =>
      a.out === b.out &&
      Math.abs(b.date - a.date) <= GROUP_WINDOW_SECONDS &&
      dayKey(new Date(a.date * 1000)) === dayKey(new Date(b.date * 1000));

    const newDay = !previous || dayKey(new Date(previous.date * 1000)) !== dayKey(date);
    if (newDay) {
      items.push({ type: 'date', key: `d-${dayKey(date)}`, label: dateLabel(date, now) });
    }

    items.push({
      type: 'message',
      key: `m-${message.id}`,
      message,
      segments: parseRichText(message.text),
      time: timeFormat.format(date),
      groupStart: !previous || !sameGroup(previous, message),
      groupEnd: !next || !sameGroup(message, next),
    });
  });

  return items;
}
