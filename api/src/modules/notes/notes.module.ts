import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Module, Post } from '@nestjs/common';
import { PrismaModule, PrismaService } from '../../prisma/prisma.service';
import { transcribe } from '../enquiries/dictate';

type Json = Record<string, any>;

/** Voice notes: dictate (Wispr Flow, OpenAI as backup), check the text, then save it against a patient. */
@Injectable()
export class NotesService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.voice_note.findMany({ orderBy: { created_at: 'desc' }, take: 100 });
  }

  async transcribe(body: Json) {
    const audio = String(body.audio ?? '');
    if (audio.length < 1000 || audio.length > 15_000_000) throw new BadRequestException({ message: 'Record a note of 1 second to 5 minutes' });
    const hints = String(body.hints ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    return transcribe(audio, ['Veda', 'OPD', 'BP', 'mg', 'ml', ...hints]);
  }

  async save(body: Json) {
    const text = String(body.text ?? '').trim();
    if (!text) throw new BadRequestException({ message: 'The note is empty' });
    let patient_name = String(body.patient_name ?? '').trim().slice(0, 100) || null;
    const enquiry_id = body.enquiry_id ? String(body.enquiry_id) : null;
    if (enquiry_id && !patient_name) {
      const e = await this.prisma.enquiry.findUnique({ where: { id: enquiry_id }, include: { call: true } });
      patient_name = ((e?.call.patient_details ?? e?.call.ai_patient_details ?? {}) as Json).full_name ?? null;
    }
    return this.prisma.voice_note.create({
      data: { enquiry_id, patient_name, text: text.slice(0, 8000), author: String(body.author ?? 'Staff').trim().slice(0, 60) || 'Staff', engine: body.engine ? String(body.engine) : null },
    });
  }
}

@Controller('v1/notes')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  list() {
    return this.notes.list();
  }

  @Post('transcribe')
  @HttpCode(200)
  transcribe(@Body() body: Json) {
    return this.notes.transcribe(body);
  }

  @Post()
  @HttpCode(200)
  save(@Body() body: Json) {
    return this.notes.save(body);
  }
}

@Module({ imports: [PrismaModule], controllers: [NotesController], providers: [NotesService] })
export class NotesModule {}
