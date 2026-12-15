export interface ChatMessage {
  /** Telegram message id; negative while a sent message is still on its way. */
  id: number;
  out: boolean;
  text: string;
  /** Unix time in seconds. */
  date: number;
  hasMedia: boolean;
  status?: 'sending' | 'failed';
}
