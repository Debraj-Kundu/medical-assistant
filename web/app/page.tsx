import Link from 'next/link';
import { Logo } from '@/components/Sidebar';
import Moments from '@/components/Moments';
import TalkButton from '@/components/TalkButton';
import VoiceWidget from '@/components/VoiceWidget';
import { Icon, Pill, Wave } from '@/components/ui';

const PHONE = process.env.NEXT_PUBLIC_DEMO_PHONE;
const LANGS = ['English', 'हिन्दी', 'বাংলা', 'தமிழ்', 'తెలుగు', 'ಕನ್ನಡ', 'മലയാളം', 'मराठी', 'ગુજરાતી', 'ਪੰਜਾਬੀ', 'ଓଡ଼ିଆ'];

export default function Landing() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Journey />
        <Features />
        <Safety />
      </main>
      <Close />
      <VoiceWidget />
      <Moments />
    </>
  );
}

function Wrap({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`wrap mx-auto w-[min(1200px,calc(100%-48px))] ${className}`}>{children}</div>;
}

function Nav() {
  return (
    <header className="nav fixed inset-x-0 top-0 z-40 border-b border-border/60 bg-white/90 backdrop-blur">
      <Wrap className="flex h-16 items-center gap-8">
        <Link href="/"><Logo /></Link>
        <div className="ml-auto flex items-center gap-2">
                    <TalkButton label="Talk to Veda" className="btn" />
        </div>
      </Wrap>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative isolate overflow-hidden pt-28 pb-16 lg:pt-32 lg:pb-24" data-enter>
      {/* Soft sage glow and a faint dot grid, so the hero never reads as an empty white page. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_55%_at_85%_35%,rgb(143_209_79/.22),transparent_70%),radial-gradient(45%_45%_at_5%_90%,rgb(30_77_43/.08),transparent_70%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 [background-image:radial-gradient(rgb(30_77_43/.12)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
      <Wrap className="grid items-center gap-10 lg:grid-cols-2">
        <div className="hero-text">
          <Pill tone="lime" dot>Live on a real Indian phone line</Pill>
          <h1 className="mt-6 text-[44px] font-semibold leading-[1.04] tracking-[-0.035em] sm:text-[60px]">
            The voice front desk for Indian hospitals.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
            Veda answers every call in 11 Indian languages, books the appointment, sends emergencies to 108,
            and hands your staff a finished enquiry before the caller hangs up.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <TalkButton className="btn" />
            <Link href="/admin/live" className="btn-ghost">Watch a live call <Icon name="arrow" /></Link>
          </div>
          {PHONE ? (
            <p className="mt-6 text-sm text-muted-foreground">
              Or call <a href={`tel:${PHONE.replace(/\s/g, '')}`} className="font-semibold text-foreground underline decoration-accent decoration-4 underline-offset-4">{PHONE}</a> from any phone.
            </p>
          ) : null}
        </div>
        <HeroCall />
      </Wrap>
    </section>
  );
}

/** The product itself: a live call as the copilot shows it. */
function HeroCall() {
  const fields: [string, string, boolean][] = [
    ['Name', 'Priya Nair', true], ['Mobile', '•••••• 4417', true], ['Symptoms', 'Knee pain', true],
    ['Since', '2 weeks', true], ['Department', 'Orthopaedics', true], ['Preferred', 'Sat, 11 am', false],
  ];
  return (
    <div data-visual className="relative hidden lg:block">
      <div data-ui className="overflow-hidden rounded-[28px] border border-border bg-white shadow-[0_40px_80px_-40px_rgb(15_31_16/.6)]">
        <div className="flex items-center gap-2 bg-forest px-5 py-3 text-white/70">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
          <span className="text-sm font-medium text-white">Incoming call</span>
          <span className="text-xs">· Hinglish</span>
          <Wave className="ml-auto text-accent" />
        </div>
        <div className="p-5">
          <div className="space-y-2.5 text-[14px]">
            <Bubble who="Caller">Mujhe knee pain hai, two weeks se. Ortho ka appointment chahiye.</Bubble>
            <Bubble who="Veda" mine>Zaroor. Aapka poora naam aur mobile number bata dijiye?</Bubble>
          </div>
          <div className="mt-5 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-[.12em] text-muted-foreground">Enquiry, filling in</p>
            <Pill tone="forest">Book appointment</Pill>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {fields.map(([k, v, done]) => (
              <div key={k} className={`rounded-xl border px-3 py-2 ${done ? 'border-[#cfe9b4] bg-accent/25' : 'border-dashed border-input'}`}>
                <dt className="text-[11px] text-muted-foreground">{k}</dt>
                <dd className={`truncate text-[13px] font-semibold ${done ? '' : 'text-muted-foreground/60'}`}>{done ? v : 'listening…'}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}

function Bubble({ who, mine, children }: { who: string; mine?: boolean; children: React.ReactNode }) {
  return (
    <div className={`flex ${mine ? 'justify-end' : ''}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${mine ? 'rounded-br-md bg-forest text-white' : 'rounded-bl-md bg-muted'}`}>
        <p className={`text-[10px] font-bold uppercase tracking-wider ${mine ? 'text-accent' : 'text-primary'}`}>{who}</p>
        <p className="mt-0.5 leading-snug">{children}</p>
      </div>
    </div>
  );
}

function Journey() {
  const steps: { n: string; title: string; text: string; ui: React.ReactNode }[] = [
    { n: '01', title: 'The patient calls', text: 'Any phone, any of 11 languages. No app, no menu to press through.',
      ui: <div className="flex flex-wrap gap-1.5">{LANGS.slice(0, 7).map((l) => <span key={l} className="rounded-full bg-white px-2.5 py-1 text-xs ring-1 ring-border">{l}</span>)}</div> },
    { n: '02', title: 'Veda fills the form while they talk', text: 'Staff watch the enquiry build itself on the Live screen.',
      ui: <div className="space-y-1.5">{['Name', 'Symptoms', 'Doctor'].map((k, i) => <div key={k} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs ring-1 ring-border"><span className={`h-1.5 w-1.5 rounded-full ${i < 2 ? 'bg-ok' : 'bg-input'}`} />{k}<span className="ml-auto text-muted-foreground">{i < 2 ? 'filled' : '…'}</span></div>)}</div> },
    { n: '03', title: 'Staff check and submit', text: 'One click, or say the correction out loud with Wispr Flow.',
      ui: <div className="flex items-center gap-2"><span className="btn btn-sm pointer-events-none">Submit enquiry</span><span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-forest"><Icon name="mic" /></span></div> },
    { n: '04', title: 'Veda calls back after the visit', text: 'How are you feeling? Worse or no answer, the team is told.',
      ui: <div className="flex flex-wrap gap-1.5"><Pill tone="ok" dot>Recovering</Pill><Pill tone="danger" dot>Needs attention</Pill></div> },
  ];
  return (
    <section id="journey" className="bg-muted/60 py-16 lg:py-24">
      <Wrap>
        <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">How it works</p>
        <h2 className="mt-2 max-w-3xl text-[40px] font-semibold leading-[1.08] tracking-[-0.03em]">How a Veda call runs, from hello to follow-up.</h2>
        <ol className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.n} className={`lift flex flex-col rounded-3xl border p-6 lg:min-h-[420px] ${i % 2 ? 'border-forest bg-forest text-white' : 'border-border bg-white'}`}>
              <span className={`font-mono text-xs font-semibold ${i % 2 ? 'text-accent' : 'text-primary'}`}>{s.n}</span>
              <h3 className="mt-3 text-lg font-semibold leading-snug">{s.title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${i % 2 ? 'text-white/75' : 'text-muted-foreground'}`}>{s.text}</p>
              <div data-ui className="mt-auto flex min-h-[150px] flex-col justify-center rounded-2xl bg-muted p-4 text-foreground [margin-top:1.5rem]">{s.ui}</div>
            </li>
          ))}
        </ol>
      </Wrap>
    </section>
  );
}

function Features() {
  const items: [string, string, string, string][] = [
    ['live', 'Live copilot', 'The enquiry card fills in while the caller speaks.', '/admin/live'],
    ['phone', 'Follow-up calls', 'Veda phones patients after the visit and flags anyone worse.', '/admin/followups'],
    ['globe', 'Doctor–patient interpreter', 'Each side speaks their own language; doses stay exact.', '/admin/interpreter'],
    ['shield', 'Patient Passport', 'Files move to a partner hospital only after a spoken yes.', '/admin/passport'],
    ['phone', 'Warm transfer', 'Veda briefs reception, then connects the patient.', '/admin/live'],
    ['chart', 'Insights and teaching', 'Unanswered questions grouped; answer once, used on every call.', '/admin/insights'],
  ];
  const rows: [string, string, string, boolean][] = [
    ['Priya Nair', 'Book appointment · Orthopaedics', 'Ready', false],
    ['Rakesh Verma', 'Chest pain · told to call 108', 'Urgent', true],
    ['Anjali Thomas', 'Test prices · HbA1c', 'Submitted', false],
    ['Meena Iyer', 'Reschedule · Cardiology', 'Ready', false],
  ];
  return (
    <section id="features" className="py-16 lg:py-24">
      <Wrap className="grid items-start gap-6 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">What it does</p>
          <h2 className="mt-2 max-w-xl text-[40px] font-semibold leading-[1.08] tracking-[-0.03em]">Veda’s front desk tools, beyond answering the phone.</h2>
          <ul className="mt-8 divide-y divide-border border-y border-border">
            {items.map(([icon, t, d, href]) => (
              <li key={t}>
                <Link href={href} className="group flex items-start gap-4 py-3.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent/60 text-forest"><Icon name={icon} className="h-[18px] w-[18px]" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold underline-offset-4 group-hover:underline">{t}</span>
                    <span className="block text-sm text-muted-foreground">{d}</span>
                  </span>
                  <Icon name="arrow" className="mt-2 h-4 w-4 text-primary transition-transform group-hover:translate-x-1" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div data-ui className="overflow-hidden rounded-[28px] border border-border bg-white shadow-[0_40px_80px_-45px_rgb(15_31_16/.55)]">
          <div className="flex items-center gap-3 bg-forest px-5 py-3.5 text-white">
            <span className="font-semibold">Enquiries</span>
            <span className="rounded-full bg-accent px-2 text-[11px] font-bold text-forest">2 waiting</span>
            <span className="ml-auto text-xs text-white/55">Veda Medical Hospital</span>
          </div>
          <div className="grid grid-cols-3 gap-3 border-b border-border p-4">
            {[['Calls today', '14'], ['Finished by Veda', '86%'], ['Urgent', '1']].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-muted p-3"><p className="text-[11px] text-muted-foreground">{k}</p><p className="text-xl font-semibold">{v}</p></div>
            ))}
          </div>
          <ul className="p-2">
            {rows.map(([n, d, st, urgent]) => (
              <li key={n} className="flex items-center gap-3 rounded-xl px-3 py-3">
                <span className={`grid h-9 w-9 place-items-center rounded-full text-xs font-bold ${urgent ? 'bg-destructive text-white' : 'bg-accent/60 text-forest'}`}>{n.split(' ').map((w) => w[0]).join('')}</span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{n}</span><span className="block truncate text-xs text-muted-foreground">{d}</span></span>
                <Pill tone={urgent ? 'danger' : st === 'Submitted' ? 'ok' : 'forest'}>{st}</Pill>
              </li>
            ))}
          </ul>
        </div>
      </Wrap>
    </section>
  );
}

function Safety() {
  const points: [string, string, string][] = [
    ['alert', 'Emergency word check', 'Chest pain, breathlessness or heavy bleeding, in English or Hindi, ends the call with a fixed 108 / 112 message, even if the AI misses it.'],
    ['lock', 'Consent before records', 'Mobile and date of birth are checked in code. A partner sees a file only after the patient agrees on the call.'],
    ['file', 'Access log for every look-up', 'Allowed or refused, each look-up is written down.'],
  ];
  return (
    <section id="safety" className="bg-forest py-16 text-white lg:py-24">
      <Wrap className="grid items-start gap-6 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.14em] text-accent">Safety</p>
          <h2 className="mt-2 text-[40px] font-semibold leading-[1.08] tracking-[-0.03em]">Veda’s safety rules for <span className="text-accent">medical calls.</span></h2>
          <p className="mt-4 max-w-md text-white/75">Veda never diagnoses and never gives medical advice. It takes the details, keeps the patient safe and hands over to people.</p>
          <ul className="mt-6 divide-y divide-white/10 border-y border-white/10">
            {points.map(([icon, t, d]) => (
              <li key={t} className="flex items-start gap-4 py-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-forest"><Icon name={icon} className="h-[18px] w-[18px]" /></span>
                <div>
                  <h3 className="font-semibold">{t}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-white/75">{d}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div data-ui className="overflow-hidden rounded-[28px] bg-white text-foreground">
          <div className="flex items-center gap-2 bg-destructive px-5 py-3.5 text-sm font-bold text-white"><span className="h-2 w-2 animate-pulse rounded-full bg-white" /> URGENT · seene mein dard</div>
          <div className="space-y-3 p-6 text-[15px]">
            <p className="w-fit max-w-[88%] rounded-2xl rounded-bl-md bg-muted px-4 py-3">Mere papa ko seene mein bahut dard ho raha hai, saans bhi phool rahi hai.</p>
            <p className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-forest px-4 py-3 text-white">Yeh emergency ho sakti hai. Abhi 108 ya 112 par call kijiye, ya nazdeeki emergency mein jaiye.</p>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
              <div className="rounded-xl bg-destructive/5 p-3"><p className="text-xs text-muted-foreground">Red flag</p><p className="font-semibold text-[#a8201a]">Chest pain, breathless</p></div>
              <div className="rounded-xl bg-muted p-3"><p className="text-xs text-muted-foreground">Staff told</p><p className="font-semibold">Live screen, in 1 s</p></div>
            </div>
          </div>
        </div>
      </Wrap>
    </section>
  );
}

function Close() {
  const lines: [string, string][] = [['தமிழ்', 'எனக்கு நாளை டாக்டர் அப்பாயின்ட்மென்ட் வேண்டும்.'], ['বাংলা', 'রক্ত পরীক্ষার দাম কত?'], ['हिन्दी', 'ओपीडी कितने बजे खुलती है?']];
  return (
    <footer id="languages" className="closing py-16 lg:py-24" data-moment="letters-assemble">
      <Wrap className="grid items-start gap-6 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary">11 languages</p>
          <h2 className="mo-la__type mt-2 text-[40px] font-semibold leading-[1.08] tracking-[-0.03em]">Veda speaks your language.</h2>
          <p className="mt-5 max-w-md text-lg leading-relaxed text-muted-foreground">English, Hindi, Hinglish, Bengali, Tamil, Telugu, Kannada, Malayalam, Marathi, Gujarati, Punjabi and Odia.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <TalkButton className="btn" label="Start a call" />
            <Link href="/admin/enquiries" className="btn-ghost">See the front desk</Link>
          </div>
        </div>
        <div data-ui className="space-y-3 rounded-[28px] bg-muted p-5">
          {lines.map(([l, t]) => (
            <div key={l} className="rounded-2xl bg-white p-4 shadow-sm">
              <Pill tone="forest">{l}</Pill>
              <p className="mt-2 font-medium">{t}</p>
            </div>
          ))}
        </div>
      </Wrap>
    </footer>
  );
}
