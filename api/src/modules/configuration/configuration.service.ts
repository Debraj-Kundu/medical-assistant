import { BadRequestException, Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';

// Docker sets CONFIGURATIONS_DIR. Elsewhere (local dev, Render checkout) the repo's configurations/ folder is found relative to the build.
const CONFIG_DIR =
  process.env.CONFIGURATIONS_DIR ||
  [join(__dirname, '..', '..', '..', '..', 'configurations'), join(process.cwd(), '..', 'configurations'), join(process.cwd(), 'configurations')].find((d) =>
    existsSync(join(d, 'messages.json')),
  ) ||
  join(__dirname, '..', '..', '..', '..', 'configurations');
export const DEFAULT_MESSAGES: Record<string, string> = JSON.parse(readFileSync(join(CONFIG_DIR, 'messages.json'), 'utf8'));

@Injectable()
export class ConfigurationService {
  constructor(private readonly prisma: PrismaService) {}

  async all(): Promise<Record<string, string>> {
    const rows = await this.prisma.configuration.findMany();
    return { ...DEFAULT_MESSAGES, ...Object.fromEntries(rows.filter((r) => r.key in DEFAULT_MESSAGES).map((r) => [r.key, r.value])) };
  }

  async update(body: unknown) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequestException({ errors: { body: 'must be an object' } });
    const errors: Record<string, string> = {};
    const entries = Object.entries(body).map(([k, v]) => {
      if (!(k in DEFAULT_MESSAGES)) errors[k] = 'unknown configuration key';
      else if (typeof v !== 'string' || !v.trim()) errors[k] = 'must not be empty';
      else if (k === 'service_status' && !['on', 'off'].includes(v.trim())) errors[k] = 'must be on or off';
      else if (v.length > 2000) errors[k] = 'must be at most 2000 characters';
      return [k, typeof v === 'string' ? v.trim() : ''] as const;
    });
    if (Object.keys(errors).length) throw new BadRequestException({ message: 'Validation failed', errors });
    await this.prisma.$transaction(
      entries.map(([key, value]) => this.prisma.configuration.upsert({ where: { key }, create: { key, value }, update: { value } })),
    );
    return this.all();
  }
}
