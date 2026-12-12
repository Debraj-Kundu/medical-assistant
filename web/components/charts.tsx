'use client';

import { ReactNode, useEffect, useRef, useState } from 'react';

/** Categorical order, validated for colour-blind separation on white (dataviz validator). Red is kept for urgent only. */
export const C = ['#2f7d4a', '#3b6fb6', '#e07a3f', '#0097a7', '#c9a227'];
export const URGENT = '#d92d20';
type Datum = { label: string; value: number; sub?: string };

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const ticks = (max: number) => {
  const top = max <= 4 ? Math.max(1, max) : Math.ceil(max / 4) * 4;
  const step = top <= 4 ? 1 : top / 4;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
};

function Tip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute z-10 min-w-[120px] -translate-x-1/2 -translate-y-full rounded-xl border border-border bg-white px-3 py-2 text-xs shadow-lg" style={{ left: x, top: y - 8 }}>
      {children}
    </div>
  );
}
const Row = ({ color, label, value }: { color: string; label: string; value: ReactNode }) => (
  <div className="flex items-center gap-2 py-0.5"><span className="h-2 w-2 rounded-full" style={{ background: color }} /><span className="text-muted-foreground">{label}</span><b className="ml-auto pl-3 tabular-nums">{value}</b></div>
);

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => <span key={i.label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: i.color }} />{i.label}</span>)}
    </div>
  );
}

export function ChartCard({ title, sub, badge, children, empty, className = '' }: { title: string; sub?: string; badge?: ReactNode; children: ReactNode; empty?: boolean; className?: string }) {
  return (
    <section className={`rounded-2xl border border-border bg-white p-5 ${className}`}>
      <div className="mb-4 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{title}</h3>
          {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
        </div>
        {badge && <span className="shrink-0 rounded-full bg-accent/50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-forest">{badge}</span>}
      </div>
      {empty ? (
        <div className="grid h-48 place-items-center rounded-xl bg-muted/50 text-center text-sm text-muted-foreground">
          <div><p className="font-medium text-foreground">No data for this range</p><p className="mt-1">Try a longer range.</p></div>
        </div>
      ) : children}
    </section>
  );
}

/** Lines over time; one series gets a soft area. Crosshair + tooltip on hover. */
export function LineChart({ data, series, colors = C, height = 240 }: { data: Record<string, any>[]; series: string[]; colors?: string[]; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 32, r: 12, t: 10, b: 28 };
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s] ?? 0)));
  const T = ticks(max);
  const top = T[T.length - 1];
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (data.length < 2 ? iw / 2 : (i * iw) / (data.length - 1));
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const every = Math.ceil(data.length / 8);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label={`${series.join(', ')} over time`}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (data.length - 1)); setHover(Math.max(0, Math.min(data.length - 1, i))); }}>
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={colors[0]} stopOpacity=".22" /><stop offset="100%" stopColor={colors[0]} stopOpacity="0" /></linearGradient>
        </defs>
        {T.map((t) => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="#eef2eb" /><text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">{t}</text></g>)}
        {data.map((d, i) => (i % every === 0 || (i === data.length - 1 && i % every >= every / 2)) && <text key={i} x={x(i)} y={height - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">{d.label}</text>)}
        {series.length === 1 && <path d={`M${x(0)},${y(0)} ${data.map((d, i) => `L${x(i)},${y(d[series[0]] ?? 0)}`).join(' ')} L${x(data.length - 1)},${y(0)}Z`} fill="url(#area)" />}
        {series.map((s, k) => (
          <path key={s} d={data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d[s] ?? 0)}`).join(' ')} fill="none" stroke={colors[k]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#c9d3c4" strokeDasharray="3 3" />}
        {hover !== null && series.map((s, k) => <circle key={s} cx={x(hover)} cy={y(data[hover][s] ?? 0)} r="4.5" fill={colors[k]} stroke="#fff" strokeWidth="2" />)}
      </svg>
      {hover !== null && (
        <Tip x={x(hover)} y={y(Math.max(...series.map((s) => data[hover][s] ?? 0)))}>
          <p className="mb-1 font-semibold">{data[hover].label}</p>
          {series.map((s, k) => <Row key={s} color={colors[k]} label={s} value={data[hover][s] ?? 0} />)}
        </Tip>
      )}
    </div>
  );
}

/** Vertical bars; several keys stack with a 2px surface gap. Value label on the tallest bar only. */
export function Bars({ data, keys = ['value'], colors = C, height = 220, highlight }: { data: Record<string, any>[]; keys?: string[]; colors?: string[]; height?: number; highlight?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 32, r: 8, t: 16, b: 30 };
  const tot = data.map((d) => keys.reduce((s, k) => s + (d[k] ?? 0), 0));
  const T = ticks(Math.max(1, ...tot));
  const top = T[T.length - 1];
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const slot = iw / data.length;
  const bw = Math.max(6, Math.min(44, slot * 0.6));
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const best = tot.indexOf(Math.max(...tot));
  const every = Math.ceil(data.length / 10);
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} role="img" aria-label="Bar chart">
        {T.map((t) => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="#eef2eb" /><text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">{t}</text></g>)}
        {data.map((d, i) => {
          const cx = pad.l + slot * i + slot / 2;
          let acc = 0;
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              {keys.map((k, j) => {
                const v = d[k] ?? 0;
                if (!v) return null;
                const y0 = y(acc), y1 = y(acc + v);
                acc += v;
                const h = Math.max(2, y0 - y1 - (acc < tot[i] ? 2 : 0));
                const c = highlight ? (i === best ? colors[0] : '#b7cbb4') : colors[j];
                return <rect key={k} x={cx - bw / 2} y={y1} width={bw} height={h} rx={Math.min(4, bw / 2)} fill={c} opacity={hover === null || hover === i ? 1 : 0.55} />;
              })}
              {i === best && tot[i] > 0 && <text x={cx} y={y(tot[i]) - 5} textAnchor="middle" className="fill-foreground text-[11px] font-semibold">{tot[i]}</text>}
              {(i % every === 0) && <text x={cx} y={height - 10} textAnchor="middle" className="fill-muted-foreground text-[10px]">{String(d.label).length > 12 ? `${String(d.label).slice(0, 11)}…` : d.label}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <Tip x={pad.l + slot * hover + slot / 2} y={y(tot[hover])}>
          <p className="mb-1 font-semibold">{data[hover].label}</p>
          {keys.length === 1 ? <p className="tabular-nums">{tot[hover]} {tot[hover] === 1 ? 'call' : 'calls'}</p> : keys.map((k, j) => <Row key={k} color={colors[j]} label={k} value={data[hover][k] ?? 0} />)}
        </Tip>
      )}
    </div>
  );
}

/** Ranked horizontal bars in HTML: label, bar, value. The leader is green, the rest a lighter tint. */
export function HBars({ data, color = C[0], unit = '' }: { data: Datum[]; color?: string; unit?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <ul className="space-y-2.5">
      {data.map((d, i) => (
        <li key={d.label} className="grid grid-cols-[minmax(90px,38%)_1fr_auto] items-center gap-3 text-sm" title={`${d.label}: ${d.value}${unit} (${Math.round((d.value * 100) / (total || 1))}%)`}>
          <span className="truncate text-right text-muted-foreground">{d.label}{d.sub && d.sub !== d.label && <span className="block text-[11px]">{d.sub}</span>}</span>
          <span className="h-3 rounded-r-md bg-muted"><span className="block h-full rounded-r-md transition-all" style={{ width: `${(d.value / max) * 100}%`, background: color, opacity: i === 0 ? 1 : 0.55 }} /></span>
          <b className="w-8 text-right tabular-nums">{d.value}</b>
        </li>
      ))}
    </ul>
  );
}

/** Ring with the total in the middle and a legend that carries share, count and a small bar. */
export function Donut({ data, colors = C, center = 'Total', size = 180 }: { data: Datum[]; colors?: string[]; center?: string; size?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const r = size / 2 - 14;
  const L = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${center} split`} className="shrink-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#f1f4ee" strokeWidth="22" />
        {data.map((d, i) => {
          const len = (d.value / total) * L;
          const el = <circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={colors[i % colors.length]} strokeWidth={hover === i ? 26 : 22}
            strokeDasharray={`${Math.max(0, len - (data.length > 1 ? 2 : 0))} ${L}`} strokeDashoffset={-off} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className="transition-all" />;
          off += len;
          return el;
        })}
        <text x="50%" y="46%" textAnchor="middle" transform={`rotate(90 ${size / 2} ${size / 2})`} className="fill-muted-foreground text-[10px] uppercase tracking-wider">{hover === null ? center : data[hover].label}</text>
        <text x="50%" y="60%" textAnchor="middle" transform={`rotate(90 ${size / 2} ${size / 2})`} className="fill-foreground text-[24px] font-semibold">{hover === null ? data.reduce((s, d) => s + d.value, 0) : data[hover].value}</text>
      </svg>
      <ul className="min-w-[180px] flex-1 space-y-3">
        {data.map((d, i) => (
          <li key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="flex items-center gap-2 text-sm"><span className="h-2.5 w-2.5 rounded-full" style={{ background: colors[i % colors.length] }} /><span className="truncate">{d.label}</span><b className="ml-auto tabular-nums">{Math.round((d.value * 100) / total)}%</b></div>
            <div className="mt-1 flex items-center gap-2"><span className="h-1 flex-1 rounded-full bg-muted"><span className="block h-full rounded-full" style={{ width: `${(d.value * 100) / total}%`, background: colors[i % colors.length] }} /></span><span className="w-6 text-right text-xs text-muted-foreground tabular-nums">{d.value}</span></div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Day × time-band grid on one green ramp (sequential). */
export function Heatmap({ days, bands, cells }: { days: string[]; bands: string[]; cells: number[][] }) {
  const max = Math.max(1, ...cells.flat());
  const ramp = ['#f4f7f1', '#d9ecc9', '#b2d99a', '#6fae6a', '#2f7d4a', '#1e4d2b'];
  const col = (n: number) => (n ? ramp[Math.min(5, 1 + Math.floor((n / max) * 4.99))] : ramp[0]);
  return (
    <div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `64px repeat(${days.length}, 1fr)` }}>
        <span />
        {days.map((d) => <span key={d} className="pb-1 text-center text-[11px] text-muted-foreground">{d}</span>)}
        {bands.map((b, j) => [
          <span key={b} className="self-center pr-2 text-right text-[11px] text-muted-foreground tabular-nums">{b} h</span>,
          ...days.map((d, i) => (
            <span key={d + b} title={`${d} ${b} h: ${cells[i][j]} call${cells[i][j] === 1 ? '' : 's'}`}
              className="grid h-9 place-items-center rounded-md text-[11px] font-semibold transition hover:ring-2 hover:ring-forest/40"
              style={{ background: col(cells[i][j]), color: cells[i][j] / max > 0.6 ? '#fff' : '#1e4d2b' }}>{cells[i][j] || ''}</span>
          )),
        ])}
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">Fewer {ramp.map((c) => <span key={c} className="h-2.5 w-5 rounded-sm" style={{ background: c }} />)} More</div>
    </div>
  );
}

/** Three-column flow (channel → request → outcome). Node colours follow the node, links take the source colour. */
export function Sankey({ links, columns, colors, height = 320 }: { links: { from: string; to: string; value: number }[]; columns: string[][]; colors: Record<string, string>; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);
  const nodeW = 12;
  const gap = 14;
  const labelW = 150;
  const iw = w - labelW;
  const cols = columns.map((c) => c.filter((n) => links.some((l) => l.from === n || l.to === n)));
  const val = (n: string) => Math.max(links.filter((l) => l.to === n).reduce((s, l) => s + l.value, 0), links.filter((l) => l.from === n).reduce((s, l) => s + l.value, 0));
  const total = Math.max(1, ...cols.map((c) => c.reduce((s, n) => s + val(n), 0)));
  const scale = (height - gap * Math.max(...cols.map((c) => c.length - 1), 0)) / total;
  const pos: Record<string, { x: number; y: number; h: number; out: number; in: number }> = {};
  cols.forEach((c, ci) => {
    let y = 0;
    const x = ci === 0 ? 110 : 110 + (ci * (iw - 110 - nodeW)) / (cols.length - 1);
    c.forEach((n) => { const h = Math.max(3, val(n) * scale); pos[n] = { x, y, h, out: 0, in: 0 }; y += h + gap; });
  });
  return (
    <div ref={ref} className="relative">
      <svg width={w} height={height} role="img" aria-label="Patient journey from channel to outcome">
        {links.map((l) => {
          const a = pos[l.from], b = pos[l.to];
          if (!a || !b) return null;
          const h = l.value * scale;
          const y0 = a.y + a.out + h / 2, y1 = b.y + b.in + h / 2;
          a.out += h; b.in += h;
          const x0 = a.x + nodeW, x1 = b.x, mx = (x0 + x1) / 2;
          const k = `${l.from}|${l.to}`;
          return (
            <path key={k} d={`M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1}`} fill="none" stroke={colors[l.from] ?? '#9fb59c'} strokeWidth={Math.max(1.5, h)}
              strokeOpacity={hover === null ? 0.32 : hover === k ? 0.6 : 0.12} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
              <title>{`${l.from} → ${l.to}: ${l.value}`}</title>
            </path>
          );
        })}
        {Object.entries(pos).map(([n, p], i) => {
          const first = cols[0].includes(n);
          return (
            <g key={n}>
              <rect x={p.x} y={p.y} width={nodeW} height={p.h} rx="3" fill={colors[n] ?? '#5b6b5c'} />
              <text x={first ? p.x - 8 : p.x + nodeW + 8} y={p.y + p.h / 2 + 4} textAnchor={first ? 'end' : 'start'} className="fill-foreground text-[12px] font-medium">
                {n} <tspan className="fill-muted-foreground font-normal">{val(n)}</tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
