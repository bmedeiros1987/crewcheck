type Point = { code: string; lat: number; lon: number };

/** One line per flown pair, whatever the direction. Never joins cities that no flight connects. */
export function monthMapPaths(segments: Array<{ from: Point; to: Point }>, limit = 60): string[] {
  const pairs = new Map<string, string>();
  for (const { from, to } of segments) {
    if (from.code === to.code) continue;
    const key = [from.code, to.code].sort().join('-');
    if (!pairs.has(key)) pairs.set(key, `color:0x2563ebff|weight:3|${from.lat},${from.lon}|${to.lat},${to.lon}`);
  }
  return [...pairs.values()].slice(0, limit);
}
