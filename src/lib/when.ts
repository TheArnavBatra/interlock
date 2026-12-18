/** "Today", "Yesterday", "3 days ago", "2 weeks ago", or a date for anything older. */
export function lastPlayedLabel(iso: string, now = new Date()): string {
  const then = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 28) return `${Math.floor(days / 7)} week${days < 14 ? '' : 's'} ago`;
  return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: then.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** The same, for the middle of a sentence: "today", "3 days ago", "on 12 Nov". */
export function lastPlayedPhrase(iso: string, now = new Date()): string {
  const label = lastPlayedLabel(iso, now);
  if (label === 'Today' || label === 'Yesterday') return label.toLowerCase();
  return label.endsWith('ago') ? label : `on ${label}`;
}
