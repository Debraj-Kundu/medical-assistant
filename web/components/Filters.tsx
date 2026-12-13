'use client';

/** Shared filters: a date range (presets or custom From–To, India time) and labelled dropdowns, the same on every page. */

export type DateRange = { preset: '' | 'today' | '7d' | '30d' | 'custom'; from: string; to: string };
export const ANY_DATE: DateRange = { preset: '', from: '', to: '' };
/** Every page opens on today. Today is the default, so it does not count as an applied filter. */
export const TODAY: DateRange = { preset: 'today', from: '', to: '' };
export const dateApplied = (r: DateRange) => r.preset !== 'today';

const IST = 330 * 60_000;
const DAY = 86_400_000;
/** Today's date in India as YYYY-MM-DD. */
export const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const istDay = (iso: string) => new Date(new Date(iso).getTime() + IST).toISOString().slice(0, 10);
const shift = (ymd: string, days: number) => new Date(Date.parse(ymd) + days * DAY).toISOString().slice(0, 10);

/** Whether a timestamp falls in the range (both custom days included). An unfinished custom range lets everything through. */
export function inRange(iso: string | null | undefined, r: DateRange) {
  if (!r.preset) return true;
  if (!iso) return false;
  const d = istDay(iso), t = todayIst();
  if (r.preset === 'today') return d === t;
  if (r.preset === '7d') return d > shift(t, -7);
  if (r.preset === '30d') return d > shift(t, -30);
  return (!r.from || d >= r.from) && (!r.to || d <= r.to);
}

const ctl = (active: boolean) => `filter-control ${active ? 'filter-active' : ''}`;

export function DateFilter({ value, onChange, label = 'Date' }: { value: DateRange; onChange: (r: DateRange) => void; label?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className={ctl(dateApplied(value))} aria-label={label} value={value.preset}
        onChange={(e) => {
          const preset = e.target.value as DateRange['preset'];
          onChange(preset === 'custom' ? { preset, from: value.from || shift(todayIst(), -6), to: value.to || todayIst() } : { ...ANY_DATE, preset });
        }}>
        <option value="">{label}: any time</option>
        <option value="today">Today</option>
        <option value="7d">Last 7 days</option>
        <option value="30d">Last 30 days</option>
        <option value="custom">Custom dates…</option>
      </select>
      {value.preset === 'custom' && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="date" className={ctl(true)} aria-label="From date" value={value.from} max={value.to || undefined}
            onChange={(e) => onChange({ ...value, from: e.target.value })} />
          to
          <input type="date" className={ctl(true)} aria-label="To date" value={value.to} min={value.from || undefined}
            onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </span>
      )}
    </div>
  );
}

export type Option = string | { value: string; label: string };

export function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Option[] }) {
  return (
    <select className={ctl(!!value)} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}: all</option>
      {options.map((o) => {
        const { value: v, label: l } = typeof o === 'string' ? { value: o, label: o } : o;
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

/** A row of filters with a count of what is applied and one button to clear them. */
export function FilterBar({ active, onClear, shown, total, children }: { active: number; onClear: () => void; shown?: number; total?: number; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {active > 0 && (
        <button className="rounded-full px-3 py-1.5 text-xs font-semibold text-primary hover:bg-muted" onClick={onClear}>
          Clear {active} filter{active === 1 ? '' : 's'}
        </button>
      )}
      {shown !== undefined && total !== undefined && active > 0 && <span className="text-xs text-muted-foreground">{shown} of {total} shown</span>}
    </div>
  );
}

/** Distinct non-empty values, sorted, for a dropdown built from the data on screen. */
export const distinct = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x && !!x.trim()))].sort((a, b) => a.localeCompare(b));

export const LANG: Record<string, string> = { en: 'English', hi: 'Hindi', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', od: 'Odia', ur: 'Urdu', mixed: 'Hinglish / mixed', unknown: 'Not detected' };
