/** Die LAN ist jedes Jahr vom 26. bis 30. Dezember */
const LAN_FIRST_DAY = 26;
const LAN_LAST_DAY = 30;

/** Text unter dem Logo: Tage bis zur nächsten LAN, während der LAN „CABD <Jahr>“ */
export function lanCountdown(now: Date): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const over = today > new Date(now.getFullYear(), 11, LAN_LAST_DAY);
  const start = new Date(now.getFullYear() + (over ? 1 : 0), 11, LAN_FIRST_DAY);
  // runden: Tage mit Zeitumstellung haben 23 oder 25 Stunden
  const days = Math.round((start.getTime() - today.getTime()) / 86_400_000);
  if (days <= 0) return `CABD ${start.getFullYear()}`;
  return days === 1 ? 'MORGEN IST LAN!' : `NOCH ${days} TAGE`;
}
