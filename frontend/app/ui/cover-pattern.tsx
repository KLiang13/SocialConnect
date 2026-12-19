// Mạng điểm nối tĩnh, phẳng 2D, sinh từ id để mỗi thẻ có hoa văn riêng nhưng ổn định giữa các lần tải.
// Dùng cho danh sách (nhiều thẻ cùng lúc); ảnh bìa lớn dùng CoverNet có chuyển động.
function seeded(id: string) {
  let state = 2166136261;
  for (const char of id) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x6d2b79f5;
    return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
  };
}

export default function CoverPattern({ id }: { id: string }) {
  const random = seeded(id);
  const points = Array.from({ length: 26 }, (_, index) => ({ x: random() * 400, y: random() * 100, pink: index % 3 !== 0 }));
  const links: { a: typeof points[number]; b: typeof points[number]; fade: number }[] = [];
  points.forEach((a, i) => points.slice(i + 1).forEach(b => {
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    if (distance < 70) links.push({ a, b, fade: 1 - distance / 70 });
  }));
  return <svg aria-hidden="true" viewBox="0 0 400 100" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
    {links.map((link, index) => <line key={index} x1={link.a.x} y1={link.a.y} x2={link.b.x} y2={link.b.y}
      stroke={link.a.pink ? '#ff7ab8' : '#b6a9ff'} strokeOpacity={0.15 + link.fade * 0.75} strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
    {points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="1.3" fill={point.pink ? '#ff9ccb' : '#d6cfff'} />)}
  </svg>;
}
