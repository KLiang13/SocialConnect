const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60],
];
const formatter = new Intl.RelativeTimeFormat('vi', { numeric: 'auto', style: 'short' });

/** Thời gian tương đối kiểu "3 phút trước"; dưới 1 phút là "Vừa xong". */
export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (Number.isNaN(abs)) return '';
  if (abs < 60) return 'Vừa xong';
  const [unit, size] = units.find(([, s]) => abs >= s) ?? units[units.length - 1];
  return formatter.format(Math.trunc(seconds / size), unit);
}
