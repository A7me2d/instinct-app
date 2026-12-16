export type MediaKind =
  | 'photo'
  | 'image'
  | 'video'
  | 'animation'
  | 'voice'
  | 'audio'
  | 'sticker'
  | 'file'
  | 'location'
  | 'contact'
  | 'poll'
  | 'unsupported';

/** A message's attachment, as /api/messages describes it. */
export interface MediaInfo {
  kind: MediaKind;
  name?: string;
  mime?: string;
  /** Bytes of the main file. */
  size?: number;
  width?: number;
  height?: number;
  /** Seconds, for video and audio. */
  duration?: number;
  /** True when /api/media can serve a thumbnail. */
  thumb?: boolean;
  /** Short text standing in for the media: a sticker's emoji, a contact's name. */
  label?: string;
}

export interface ChatMessage {
  /** Telegram message id; negative while a sent message is still on its way. */
  id: number;
  out: boolean;
  text: string;
  /** Unix time in seconds. */
  date: number;
  media: MediaInfo | null;
  status?: 'sending' | 'failed';
  /** Upload progress from 0 to 1 while a file is being sent. */
  progress?: number;
  /** Object URL of a file this device sent, shown instead of fetching it back. */
  localUrl?: string;
}
