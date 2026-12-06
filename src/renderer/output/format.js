const nf = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

export function fmt(value, format) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (format === 'percent' && typeof value === 'number') return `${nf.format(Math.round(value * 10) / 10)}%`;
  if (format === 'ratio' && typeof value === 'number') return nf.format(Math.round(value * 1000) / 1000);
  if (format === 'duration_ms' && typeof value === 'number') return value >= 1000 ? `${nf.format(value / 1000)} s` : `${nf.format(value)} ms`;
  if (format === 'bytes' && typeof value === 'number') return value > 1048576 ? `${nf.format(value / 1048576)} MB` : `${nf.format(value / 1024)} KB`;
  if (format === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  }
  if (typeof value === 'number') return nf.format(value);
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export const PALETTE = ['#4f6bed', '#18a999', '#f2a541', '#e5566d', '#8e6cef', '#3fa7d6', '#9ccc65', '#ff8a65'];
