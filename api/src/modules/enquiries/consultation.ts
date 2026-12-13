import { ServiceUnavailableException } from '@nestjs/common';

export type Prescription = { medicine: string; dose: string | null; frequency: string | null; duration: string | null; instructions: string | null };
export type ConsultationNote = {
  summary: string;
  complaints: string[];
  findings: string | null;
  prescriptions: Prescription[];
  advice: string[];
  tests: string[];
  follow_up: string | null;
};

type Line = { role: string; content: string };

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (v: unknown) => (Array.isArray(v) ? v.map(text).filter((x): x is string => !!x) : []);

/** Keeps only the expected shape, so the screen never shows a stray field or a non-string. */
export function cleanNote(raw: any): ConsultationNote {
  const rx = Array.isArray(raw?.prescriptions) ? raw.prescriptions : [];
  return {
    summary: text(raw?.summary) ?? 'No summary.',
    complaints: list(raw?.complaints),
    findings: text(raw?.findings),
    prescriptions: rx
      .map((p: any) => ({ medicine: text(p?.medicine), dose: text(p?.dose), frequency: text(p?.frequency), duration: text(p?.duration), instructions: text(p?.instructions) }))
      .filter((p: { medicine: string | null }): p is Prescription => !!p.medicine),
    advice: list(raw?.advice),
    tests: list(raw?.tests),
    follow_up: text(raw?.follow_up),
  };
}

/**
 * The interpreter session as a doctor's note: what the patient told, what the doctor found, prescribed and advised.
 * Only what the doctor actually said is kept; medicine names and doses exactly as spoken.
 */
export async function summariseConsultation(lines: Line[], doctorLang: string, patientLang: string): Promise<ConsultationNote> {
  if (!process.env.OPENAI_API_KEY) throw new ServiceUnavailableException('OPENAI_API_KEY not set');
  const transcript = lines
    .map((l) => `${l.role === 'assistant' ? 'Veda (translation)' : 'Spoken'}: ${l.content}`)
    .join('\n');
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({
      model: process.env.CONSULT_MODEL || 'gpt-4.1',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `This is a doctor-patient consultation held through Veda, a live interpreter.
The doctor speaks ${doctorLang}; the patient speaks ${patientLang}. A "Spoken" line in the doctor's language is the doctor,
in the patient's language the patient; each "Veda (translation)" line repeats the line before it in the other language.
Write the doctor's note in simple English. Return JSON:
{"summary": "2-3 sentences: why the patient came and what the doctor decided",
 "complaints": ["the patient's problems as they told them, with how long"],
 "findings": "the doctor's assessment or diagnosis, only if the doctor said one, else null",
 "prescriptions": [{"medicine": "", "dose": "", "frequency": "", "duration": "", "instructions": "e.g. after food"}],
 "advice": ["what the doctor told the patient to do or avoid"],
 "tests": ["tests or scans the doctor asked for"],
 "follow_up": "when to come back, or null"}
Strict rules: use ONLY what the doctor actually said. Never add a medicine, dose, test, diagnosis or advice the doctor did not say.
Keep medicine names, strengths and numbers exactly as spoken. A field the doctor did not mention is null or an empty list.`,
        },
        { role: 'user', content: transcript },
      ],
    }),
  });
  if (!r.ok) throw new ServiceUnavailableException(`Could not write the consultation summary (${r.status})`);
  return cleanNote(JSON.parse(((await r.json()) as any).choices?.[0]?.message?.content ?? '{}'));
}
