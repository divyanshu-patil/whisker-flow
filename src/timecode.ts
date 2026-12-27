export const formatTimecode = (t: number, fps: number) => {
  const f = Math.round(t * fps), s = Math.floor(f / fps);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, f % fps].map(n => String(n).padStart(2, '0')).join(':');
};
// Accepts 00:00:05:12 or just digits, read from the right in pairs: 512 is 5 seconds 12 frames.
export const parseTimecode = (text: string, fps: number) => {
  const parts = /[:;.]/.test(text) ? text.split(/[:;.]/) : text.replace(/\D/g, '').padStart(8, '0').slice(-8).match(/../g)!;
  const [f = 0, s = 0, m = 0, h = 0] = parts.map(Number).reverse();
  const t = h * 3600 + m * 60 + s + f / fps;
  return Number.isFinite(t) && text.trim() ? t : null;
};
