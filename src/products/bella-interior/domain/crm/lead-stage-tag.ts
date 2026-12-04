/** Remove legacy lead-stage note tags without scanning the same suffix repeatedly. */
export function stripLeadStageTags(notes: string): string {
  const prefix = /\[lead stage/gi;
  const chunks: string[] = [];
  let cursor = 0;
  let removed = false;
  let match: RegExpExecArray | null;

  while ((match = prefix.exec(notes)) !== null) {
    const close = notes.indexOf(']', match.index + match[0].length);
    if (close < 0) break;
    chunks.push(notes.slice(cursor, match.index));
    cursor = close + 1;
    prefix.lastIndex = cursor;
    removed = true;
  }

  if (!removed) return notes.trim();
  chunks.push(notes.slice(cursor));
  return chunks.join('').split('|').map((part) => part.trim()).filter(Boolean).join(' | ');
}
