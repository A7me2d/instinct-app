/** Turns a chat message into what should be read aloud: no markdown, links or emoji. */
export function speakableText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'لينك')
    .replace(/[*_`~#>|]+/g, ' ')
    .replace(/\p{Extended_Pictographic}|️/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits text at sentence ends into pieces no longer than `max`, for speech engines that cut off. */
export function splitSentences(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?؟\n،,]+[.!?؟\n،,]*/g) ?? [text];
  const pieces: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if ((current + sentence).length > max && current) {
      pieces.push(current.trim());
      current = '';
    }
    current += sentence;
  }
  if (current.trim()) {
    pieces.push(current.trim());
  }
  return pieces;
}
