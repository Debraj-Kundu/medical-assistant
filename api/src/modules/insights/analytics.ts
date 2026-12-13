import { PrismaService } from '../../prisma/prisma.service';

/**
 * Hospital analytics for the Insights tabs (Operations, Patients, Clinical).
 * Everything is computed from calls, enquiries and follow-ups in the chosen range, in India time (IST).
 */
type Json = Record<string, any>;
export type Range = '24h' | '7d' | '30d' | '12m' | 'custom';

const IST = 330 * 60_000;
const DAY = 86_400_000;
const BANDS = ['00–04', '04–08', '08–12', '12–16', '16–20', '20–24'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AGE = ['0–10', '11–20', '21–30', '31–40', '41–50', '51–60', '61–70', '71–80', '80+'];

/** Symptom families, checked in order (headache before pain). English and common Hindi words. */
const FAMILIES: [string, RegExp][] = [
  ['Headache & nerves', /head ?ache|migraine|sir ?dard|dizz|chakkar|numb|seizure|fits|paraly/i],
  ['Heart & BP', /chest|heart|seene|\bbp\b|blood pressure|palpitat/i],
  ['Breathing', /breath|saans|asthma|cough|khaans|wheez/i],
  ['Fever & infection', /fever|bukhar|bukhaar|cold|flu|infection|typhoid|dengue|malaria/i],
  ['Stomach', /stomach|pet|vomit|ulti|diarr|loose motion|acidity|gas|constipat|digest/i],
  ['Skin', /skin|rash|itch|khujli|acne|allerg/i],
  ['Bones & joints', /knee|joint|back ?pain|kamar|bone|fracture|sprain|shoulder|neck|ghutna/i],
  ['Sugar & thyroid', /sugar|diabet|thyroid/i],
  ["Women's health", /pregnan|period|menstru|pcod|pcos/i],
  ['Eye, ear & throat', /eye|aankh|ear|kaan|throat|gala|nose|sinus/i],
  ['Pain (other)', /pain|ache|dard/i],
];
const family = (s: string) => FAMILIES.find(([, re]) => re.test(s))?.[0] ?? 'Other';

const CITY: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', calcutta: 'Kolkata', madras: 'Chennai', gurgaon: 'Gurugram', poona: 'Pune', baroda: 'Vadodara', trivandrum: 'Thiruvananthapuram', mysore: 'Mysuru', cochin: 'Kochi' };
const city = (c: string) => CITY[c.trim().toLowerCase()] ?? nice(c.trim());
const ist = (d: Date) => new Date(d.getTime() + IST);
const band = (d: Date) => Math.floor(ist(d).getUTCHours() / 4);
const weekday = (d: Date) => (ist(d).getUTCDay() + 6) % 7;
const inc = (m: Record<string, number>, k: string, n = 1) => { m[k] = (m[k] ?? 0) + n; };
const top = (m: Record<string, number>, n = 8) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([label, value]) => ({ label, value }));
const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Time buckets for the range, aligned to IST bands, days or months, oldest first. */
function buckets(range: Exclude<Range, 'custom'>, now = new Date()) {
  const out: { label: string; start: number; end: number }[] = [];
  const n = ist(now);
  if (range === '24h') {
    const endIst = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), (Math.floor(n.getUTCHours() / 4) + 1) * 4);
    for (let i = 5; i >= 0; i--) {
      const s = endIst - (i + 1) * 4 * 3_600_000;
      out.push({ label: `${BANDS[new Date(s).getUTCHours() / 4]} h`, start: s - IST, end: s - IST + 4 * 3_600_000 });
    }
  } else if (range === '12m') {
    for (let i = 11; i >= 0; i--) {
      const s = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - i, 1);
      const e = Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - i + 1, 1);
      out.push({ label: MONTHS[new Date(s).getUTCMonth()], start: s - IST, end: e - IST });
    }
  } else {
    const days = range === '7d' ? 7 : 30;
    const today = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
    for (let i = days - 1; i >= 0; i--) {
      const s = today - i * DAY;
      const d = new Date(s);
      out.push({ label: range === '7d' ? WEEK[(d.getUTCDay() + 6) % 7] : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, start: s - IST, end: s - IST + DAY });
    }
  }
  return out;
}

/** Buckets for a custom IST date range (YYYY-MM-DD, both days included): 4-hour bands for one day, days up to 62, else months. */
function customBuckets(from: string, to: string) {
  const day = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const a = day(from), b = day(to);
  const out: { label: string; start: number; end: number }[] = [];
  const days = (b - a) / DAY + 1;
  if (days === 1) {
    for (let i = 0; i < 6; i++) out.push({ label: `${BANDS[i]} h`, start: a + i * 4 * 3_600_000 - IST, end: a + (i + 1) * 4 * 3_600_000 - IST });
  } else if (days <= 62) {
    for (let s = a; s <= b; s += DAY) { const d = new Date(s); out.push({ label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`, start: s - IST, end: s + DAY - IST }); }
  } else {
    const f = new Date(a), years = new Date(a).getUTCFullYear() !== new Date(b).getUTCFullYear();
    for (let m = 0; ; m++) {
      const s = Math.max(a, Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + m, 1));
      if (s > b) break;
      const e = Math.min(b + DAY, Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + m + 1, 1));
      const d = new Date(s);
      out.push({ label: `${MONTHS[d.getUTCMonth()]}${years ? ` ${String(d.getUTCFullYear()).slice(2)}` : ''}`, start: s - IST, end: e - IST });
    }
  }
  return out;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The chosen period: a preset, or a custom from-to (both days included, at most 366 days). Bad input falls back to 30 days. */
export function period(rangeIn?: string, from?: string, to?: string) {
  if (rangeIn === 'custom' && from && to && DATE.test(from) && DATE.test(to) && from <= to
    && !isNaN(Date.parse(from)) && !isNaN(Date.parse(to)) && (Date.parse(to) - Date.parse(from)) / DAY <= 366) {
    const B = customBuckets(from, to);
    return { range: 'custom' as Range, from, to, B, since: new Date(B[0].start), until: new Date(B[B.length - 1].end) };
  }
  const range: Range = (['24h', '7d', '30d', '12m'] as const).includes(rangeIn as never) ? (rangeIn as Range) : '30d';
  const B = buckets(range as Exclude<Range, 'custom'>);
  return { range, from: null, to: null, B, since: new Date(B[0].start), until: new Date(B[B.length - 1].end) };
}

export function ageOf(dob: unknown, at: Date) {
  const d = typeof dob === 'string' ? new Date(dob) : null;
  if (!d || isNaN(d.getTime())) return null;
  const a = (at.getTime() - d.getTime()) / (365.25 * DAY);
  return a >= 0 && a < 120 ? Math.floor(a) : null;
}
const ageBand = (a: number) => AGE[Math.min(8, a === 0 ? 0 : Math.floor((a - 1) / 10))];
const mask = (p: string) => (p.length > 4 ? `••••${p.slice(-4)}` : p);

export async function analytics(prisma: PrismaService, rangeIn: string, fromIn?: string, toIn?: string) {
  const { range, from, to, B, since, until } = period(rangeIn, fromIn, toIn);
  const at = (t: Date) => B.findIndex((b) => t.getTime() >= b.start && t.getTime() < b.end);

  const [calls, followups] = await Promise.all([
    prisma.call.findMany({ where: { created_at: { gte: since, lt: until } }, include: { enquiries: true }, orderBy: { created_at: 'asc' } }),
    prisma.followup.findMany({ where: { created_at: { gte: since, lt: until } } }),
  ]);
  const inbound = calls.filter((c) => c.kind === 'intake' || c.kind === 'callback');
  const outbound = calls.filter((c) => c.kind === 'followup');
  const enquiries = inbound.flatMap((c) => c.enquiries.map((e) => ({ ...e, call: c, d: ((e.final_payload ?? e.ai_payload) as Json)?.category_details ?? {} })));

  // ---------- Operations ----------
  const overTime = B.map((b) => ({ label: b.label, Inbound: 0, Outbound: 0 }));
  for (const c of inbound) if (at(c.created_at) >= 0) overTime[at(c.created_at)].Inbound++;
  for (const c of outbound) if (at(c.created_at) >= 0) overTime[at(c.created_at)].Outbound++;

  const heat = WEEK.map(() => BANDS.map(() => 0));
  for (const c of inbound) heat[weekday(c.created_at)][band(c.created_at)]++;
  let peak = { day: -1, band: -1, n: 0 };
  heat.forEach((r, d) => r.forEach((n, b) => { if (n > peak.n) peak = { day: d, band: b, n }; }));

  const dur = ['0–1', '1–2', '2–3', '3–4', '4–5', '5–6', '6–8', '8+'].map((label) => ({ label: `${label} min`, value: 0 }));
  for (const c of inbound) {
    const m = (c.duration ?? 0) / 60;
    dur[m < 6 ? Math.floor(m) : m < 8 ? 6 : 7].value++;
  }
  const durTotal = inbound.reduce((s, c) => s + (c.duration ?? 0), 0);

  const byType: Record<string, number> = {};
  const medical: Record<string, number> = {};
  const admin: Record<string, number> = {};
  const categories: Record<string, number> = {};
  for (const e of enquiries) {
    inc(byType, e.enquiry_type);
    inc(categories, nice(e.category));
    if (e.enquiry_type === 'medical') inc(medical, String(e.d.department_or_doctor || 'Not given'));
    else inc(admin, nice(e.category));
  }
  const languages: Record<string, number> = {};
  for (const c of inbound) inc(languages, c.language || 'unknown');

  const urgent = inbound.filter((c) => c.is_urgent).length;
  const transferred = inbound.filter((c) => c.is_transferred && !c.is_urgent).length;
  const solo = inbound.length - urgent - transferred;

  // ---------- Patients ----------
  const who = (c: (typeof calls)[number]) => {
    const p = (c.patient_details ?? c.ai_patient_details ?? {}) as Json;
    return { key: String(c.caller_phone || p.mobile_number || c.id), name: p.full_name as string | undefined, p };
  };
  const perCaller: Record<string, { n: number; name?: string; phone: string }> = {};
  for (const c of inbound) {
    const w = who(c);
    perCaller[w.key] ??= { n: 0, name: w.name, phone: w.key };
    perCaller[w.key].n++;
    perCaller[w.key].name ||= w.name;
  }
  const freqBand = (n: number) => (n === 1 ? 'One-time' : n <= 3 ? '2–3 calls' : n <= 6 ? '4–6 calls' : '7+ calls');
  const repeat = B.map((b) => ({ label: b.label, 'One-time': 0, '2–3 calls': 0, '4–6 calls': 0, '7+ calls': 0 } as Record<string, any>));
  const seen = B.map(() => new Set<string>());
  for (const c of inbound) {
    const i = at(c.created_at);
    const k = who(c).key;
    if (i < 0 || seen[i].has(k)) continue;
    seen[i].add(k);
    repeat[i][freqBand(perCaller[k].n)]++;
  }
  const callers = Object.values(perCaller);
  const ages: Record<string, number> = Object.fromEntries(AGE.map((a) => [a, 0]));
  const gender: Record<string, number> = {};
  const forWhom: Record<string, number> = {};
  let aged = 0;
  let over60 = 0;
  for (const c of inbound) {
    const { p } = who(c);
    const a = ageOf(p.date_of_birth, c.created_at);
    if (a !== null) { inc(ages, ageBand(a)); aged++; if (a >= 60) over60++; }
    if (p.gender) inc(gender, nice(String(p.gender)));
    if (p.is_self === true) inc(forWhom, 'Self');
    else if (p.is_self === false) inc(forWhom, p.relationship ? nice(String(p.relationship)) : 'Family member');
  }
  const ageTop = top(ages, 1)[0];
  const cities: Record<string, number> = {};
  for (const e of enquiries) if (e.d.branch_city) inc(cities, city(String(e.d.branch_city)));

  // Journey: channel → request type → outcome (one path per call).
  const links: Record<string, number> = {};
  for (const c of inbound) {
    const channel = c.caller_phone || c.room_name.startsWith('call-') ? 'Phone line' : 'Website';
    const types = new Set(c.enquiries.map((e) => e.enquiry_type));
    const type = c.is_urgent ? 'Emergency' : types.has('medical') ? 'Medical' : types.size ? 'Admin' : 'No request';
    const st = c.enquiries.map((e) => e.status);
    const outcome = c.is_urgent ? 'Told to call 108' : c.is_transferred ? 'Handed to reception'
      : st.includes('submitted') ? 'Sent to hospital' : st.length ? 'Waiting for review' : 'Ended early';
    inc(links, `${channel}|${type}`);
    inc(links, `${type}|${outcome}`);
  }

  // ---------- Clinical ----------
  const fam: Record<string, number> = {};
  const raw: Record<string, number> = {};
  const famTime: Record<string, number[]> = {};
  for (const e of enquiries) {
    const s = String(e.d.symptoms || '').trim();
    if (!s) continue;
    const f = family(s);
    inc(fam, f);
    inc(raw, s.length > 40 ? `${s.slice(0, 40)}…` : nice(s));
    famTime[f] ??= B.map(() => 0);
    const i = at(e.created_at);
    if (i >= 0) famTime[f][i]++;
  }
  const famTop = top(fam, 4).map((x) => x.label);
  const symptomTime = B.map((b, i) => Object.fromEntries([['label', b.label], ...famTop.map((f) => [f, famTime[f][i]])]));
  const medicalCalls = inbound.filter((c) => c.is_urgent || c.enquiries.some((e) => e.enquiry_type === 'medical')).length;
  const adminCalls = inbound.filter((c) => !c.is_urgent && c.enquiries.length && c.enquiries.every((e) => e.enquiry_type !== 'medical')).length;

  const appt: Record<string, number> = {};
  for (const e of enquiries) if (/appointment/.test(e.category)) inc(appt, nice(e.status));
  const fuOut: Record<string, number> = {};
  const notices: Record<string, number> = {};
  for (const f of followups) {
    const k = nice(f.outcome ?? (f.status === 'no_answer' ? 'no answer' : f.status));
    inc(f.kind === 'notice' ? notices : fuOut, k);
  }
  const fuDone = followups.filter((f) => f.kind !== 'notice' && f.outcome);
  const redFlags = inbound.filter((c) => c.is_urgent).slice(-8).reverse()
    .map((c) => ({ reason: c.red_flag_reason || 'Emergency words heard', at: c.created_at, language: c.language }));

  return {
    range,
    from,
    to,
    refreshed_at: new Date(),
    buckets: B.map((b) => b.label),
    operations: {
      kpi: {
        calls: inbound.length,
        outbound: outbound.length,
        avg_seconds: inbound.length ? Math.round(durTotal / inbound.length) : 0,
        admin_pct: pct(byType.admin ?? 0, enquiries.length),
        medical_pct: pct(byType.medical ?? 0, enquiries.length),
        admin: byType.admin ?? 0,
        medical: byType.medical ?? 0,
        peak: peak.n ? { day: WEEK[peak.day], band: BANDS[peak.band], calls: peak.n } : null,
        solo_pct: pct(solo, inbound.length),
      },
      over_time: overTime,
      heatmap: { days: WEEK, bands: BANDS, cells: heat },
      duration: dur,
      categories: top(categories, 5),
      medical: top(medical),
      admin: top(admin),
      languages: top(languages),
      outcomes: [
        { label: 'Finished by Veda', value: solo },
        { label: 'Handed to reception', value: transferred },
        { label: 'Told to call 108', value: urgent },
      ],
    },
    patients: {
      kpi: {
        callers: callers.length,
        one_time_pct: pct(callers.filter((c) => c.n === 1).length, callers.length),
        age_band: ageTop?.value ? ageTop.label : null,
        age_band_pct: ageTop?.value ? pct(ageTop.value, aged) : 0,
        over60_pct: pct(over60, aged),
        family_pct: pct(Object.entries(forWhom).filter(([k]) => k !== 'Self').reduce((s, [, v]) => s + v, 0), Object.values(forWhom).reduce((s, v) => s + v, 0)),
      },
      repeat,
      frequent: callers.sort((a, b) => b.n - a.n).slice(0, 6).map((c) => ({ label: c.name || mask(c.phone), sub: mask(c.phone), value: c.n })),
      ages: AGE.map((label) => ({ label, value: ages[label] })),
      gender: top(gender),
      for_whom: top(forWhom),
      cities: top(cities, 6),
      journey: Object.entries(links).map(([k, value]) => { const [from, to] = k.split('|'); return { from, to, value }; }),
    },
    clinical: {
      kpi: {
        clinical_pct: pct(medicalCalls, inbound.length),
        clinical: medicalCalls,
        top_family: top(fam, 1)[0] ?? null,
        red_flags: urgent,
        recovering_pct: pct(fuDone.filter((f) => f.outcome === 'recovering').length, fuDone.length),
        followups: fuDone.length,
      },
      families: top(fam, 10),
      symptom_series: famTop,
      symptom_time: symptomTime,
      symptoms: top(raw, 8),
      departments: top(medical),
      mix: [
        { label: 'Medical', value: medicalCalls },
        { label: 'Admin', value: adminCalls },
        { label: 'No request', value: inbound.length - medicalCalls - adminCalls },
      ],
      redirected: [
        { label: 'Told to call 108 / 112', value: urgent },
        { label: 'Handed to reception', value: transferred },
        { label: 'Follow-up flagged for doctor', value: followups.filter((f) => f.kind !== 'notice' && f.needs_attention).length },
      ],
      red_flags: redFlags,
      appointments: top(appt),
      followup_outcomes: top(fuOut),
      notice_outcomes: top(notices),
    },
  };
}
