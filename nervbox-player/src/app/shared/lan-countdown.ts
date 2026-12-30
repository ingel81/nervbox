/** Mitternacht (Ortszeit) eines Datums yyyy-MM-dd */
function localDay(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Text unter dem Logo: Tage bis zur nächsten LAN, während der LAN „CABD 2027“, danach „SEIT 1996“ */
export function lanCountdown(
  start: string | undefined,
  end: string | undefined,
  now: Date,
): string {
  if (!start || !end) return 'SEIT 1996';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today > localDay(end)) return 'SEIT 1996';
  // runden: Tage mit Zeitumstellung haben 23 oder 25 Stunden
  const days = Math.round((localDay(start).getTime() - today.getTime()) / 86_400_000);
  if (days <= 0) return `CABD ${start.slice(0, 4)}`;
  return days === 1 ? 'MORGEN IST LAN!' : `NOCH ${days} TAGE`;
}
