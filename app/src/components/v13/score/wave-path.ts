/** SVG path of a mirrored waveform envelope: `peaks` (0..1) squeezed to one column per ~1.5 px, each the loudest peak it covers. */
export function wavePath(peaks: readonly number[], width: number, height: number): string {
  const n = peaks.length;
  if (!n || width < 2 || height < 2) return '';
  const cols = Math.max(1, Math.min(n, Math.floor(width / 1.5)));
  const mid = height / 2;
  const top: string[] = [];
  const bottom: string[] = [];
  for (let c = 0; c < cols; c++) {
    const start = Math.floor((c * n) / cols);
    const end = Math.max(start + 1, Math.floor(((c + 1) * n) / cols));
    let v = 0;
    for (let i = start; i < end; i++) if (peaks[i] > v) v = peaks[i];
    const x = (((c + 0.5) / cols) * width).toFixed(1);
    const h = Math.max(0.5, Math.min(1, v) * (mid - 1));
    top.push(`${x} ${(mid - h).toFixed(1)}`);
    bottom.push(`${x} ${(mid + h).toFixed(1)}`);
  }
  return `M0 ${mid}L${top.join('L')}L${width} ${mid}L${bottom.reverse().join('L')}Z`;
}
