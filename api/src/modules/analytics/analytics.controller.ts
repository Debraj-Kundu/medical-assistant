import { BadRequestException, Controller, Get, Module, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

// Buckets are IST days/months; created_at is stored as UTC.
const IST = Prisma.sql`interval '5 hours 30 minutes'`;
const RANGES = { day: { n: 30, step: '1 day' }, month: { n: 12, step: '1 month' } } as const;
const LENGTH_BINS = ['<30s', '30-60s', '1-2m', '2-3m', '3-4m', '4m+'];

type Period = keyof typeof RANGES;
type Num = Record<string, number>;

@Controller('v1/analytics')
export class AnalyticsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async get(@Query('period') period = 'day', @Query('category') category = '', @Query('language') language = '') {
    if (!(period in RANGES)) throw new BadRequestException('period must be day or month');
    if (category.length > 40 || language.length > 20) throw new BadRequestException('filter too long');
    const { n, step } = RANGES[period as Period];
    const p = Prisma.sql`${period}::text`;
    const now = Prisma.sql`date_trunc(${p}, (now() AT TIME ZONE 'UTC') + ${IST})`;
    const curStart = Prisma.sql`(${now} - ${n - 1} * ${step}::interval)`;
    const curEnd = Prisma.sql`(${now} + ${step}::interval)`;
    const prevStart = Prisma.sql`(${curStart} - ${n} * ${step}::interval)`;

    // Category filters calls by "has an enquiry of that category"; language filters enquiries by their call.
    const callWhere = (from: Prisma.Sql, to: Prisma.Sql) => Prisma.sql`
      call.created_at + ${IST} >= ${from} AND call.created_at + ${IST} < ${to}
      ${language ? Prisma.sql`AND call.language = ${language}` : Prisma.empty}
      ${category ? Prisma.sql`AND EXISTS (SELECT 1 FROM enquiry x WHERE x.call_id = call.id AND x.category = ${category})` : Prisma.empty}`;
    const enqWhere = (from: Prisma.Sql, to: Prisma.Sql) => Prisma.sql`
      enquiry.created_at + ${IST} >= ${from} AND enquiry.created_at + ${IST} < ${to}
      ${category ? Prisma.sql`AND enquiry.category = ${category}` : Prisma.empty}
      ${language ? Prisma.sql`AND EXISTS (SELECT 1 FROM call x WHERE x.id = enquiry.call_id AND x.language = ${language})` : Prisma.empty}`;
    const cur = { c: callWhere(curStart, curEnd), e: enqWhere(curStart, curEnd) };
    const payload = Prisma.sql`coalesce(enquiry.final_payload, enquiry.ai_payload)->'category_details'`;

    const totals = (w: { c: Prisma.Sql; e: Prisma.Sql }) => this.prisma.$queryRaw<Num[]>`
      SELECT (SELECT count(*) FROM call WHERE ${w.c})::int AS calls,
             (SELECT count(*) FILTER (WHERE is_urgent) FROM call WHERE ${w.c})::int AS urgent,
             (SELECT count(*) FILTER (WHERE is_transferred) FROM call WHERE ${w.c})::int AS transferred,
             (SELECT coalesce(round(avg(duration)), 0) FROM call WHERE ${w.c})::int AS avg_duration,
             (SELECT count(*) FROM enquiry WHERE ${w.e})::int AS enquiries,
             (SELECT count(*) FILTER (WHERE status = 'submitted') FROM enquiry WHERE ${w.e})::int AS submitted`;

    const [current, previous, series, heatmap, lengths, categories, languages, departments, branches] = await Promise.all([
      totals(cur).then((r) => r[0]),
      totals({ c: callWhere(prevStart, curStart), e: enqWhere(prevStart, curStart) }).then((r) => r[0]),
      this.prisma.$queryRaw<Num[]>`
        WITH b AS (SELECT generate_series(${curStart}, ${now}, ${step}::interval) AS bk),
        c AS (SELECT date_trunc(${p}, created_at + ${IST}) AS bk, count(*) AS calls, count(*) FILTER (WHERE is_urgent) AS urgent,
                     avg(duration) AS avg_duration FROM call WHERE ${cur.c} GROUP BY 1),
        e AS (SELECT date_trunc(${p}, created_at + ${IST}) AS bk, count(*) FILTER (WHERE enquiry_type = 'medical') AS medical,
                     count(*) FILTER (WHERE enquiry_type = 'admin') AS admin, count(*) FILTER (WHERE status = 'submitted') AS submitted
              FROM enquiry WHERE ${cur.e} GROUP BY 1)
        SELECT to_char(b.bk, 'YYYY-MM-DD') AS bucket, coalesce(c.calls, 0)::int AS calls, coalesce(e.medical, 0)::int AS medical,
               coalesce(e.admin, 0)::int AS admin, coalesce(e.submitted, 0)::int AS submitted, coalesce(c.urgent, 0)::int AS urgent,
               coalesce(round(c.avg_duration), 0)::int AS avg_duration
        FROM b LEFT JOIN c ON c.bk = b.bk LEFT JOIN e ON e.bk = b.bk ORDER BY b.bk`,
      this.prisma.$queryRaw<Num[]>`
        SELECT extract(isodow FROM created_at + ${IST})::int AS dow, extract(hour FROM created_at + ${IST})::int AS hour, count(*)::int AS calls
        FROM call WHERE ${cur.c} GROUP BY 1, 2`,
      this.prisma.$queryRaw<Num[]>`
        SELECT CASE WHEN duration < 30 THEN 0 WHEN duration < 60 THEN 1 WHEN duration < 120 THEN 2
                    WHEN duration < 180 THEN 3 WHEN duration < 240 THEN 4 ELSE 5 END AS bin, count(*)::int AS calls
        FROM call WHERE ${cur.c} AND duration IS NOT NULL GROUP BY 1`,
      this.count(Prisma.sql`SELECT category AS key, count(*)::int AS count FROM enquiry WHERE ${cur.e} GROUP BY 1`),
      this.count(Prisma.sql`SELECT coalesce(language, 'unknown') AS key, count(*)::int AS count FROM call WHERE ${cur.c} GROUP BY 1`),
      this.count(Prisma.sql`SELECT ${payload}->>'department_or_doctor' AS key, count(*)::int AS count FROM enquiry
        WHERE ${cur.e} AND enquiry.category = 'book_appointment' AND ${payload}->>'department_or_doctor' IS NOT NULL GROUP BY 1`),
      this.count(Prisma.sql`SELECT ${payload}->>'branch_city' AS key, count(*)::int AS count FROM enquiry
        WHERE ${cur.e} AND ${payload}->>'branch_city' IS NOT NULL GROUP BY 1`),
    ]);

    const byBin = new Map(lengths.map((l) => [l.bin, l.calls]));
    return {
      period,
      current,
      previous,
      series,
      heatmap,
      lengths: LENGTH_BINS.map((label, i) => ({ label, calls: byBin.get(i) ?? 0 })),
      categories,
      languages,
      departments,
      branches,
    };
  }

  private count(q: Prisma.Sql) {
    return this.prisma.$queryRaw<{ key: string; count: number }[]>`${q} ORDER BY 2 DESC`;
  }
}

@Module({ controllers: [AnalyticsController] })
export class AnalyticsModule {}
