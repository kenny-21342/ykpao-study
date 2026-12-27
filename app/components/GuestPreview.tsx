'use client';
import { useTranslations } from '@/app/components/Language';

import Link from 'next/link';
import { guestFilename, guestPapers } from '@/lib/guest-papers';
import type { MainTab } from './routing';
import { PageHeader } from './ui';

export function GuestActions() {
  const tr = useTranslations();
  return (
    <div className="flex items-center gap-3 text-sm font-semibold lg:hidden">
      <Link href="/auth/login" className="text-secondary hover:text-primary">{tr("Sign in")}</Link>
      <Link href="/auth/signup" className="rounded-lg bg-accent px-3 py-2 text-accent-fg hover:bg-accent-hover">{tr("Sign up")}</Link>
    </div>
  );
}

// Transcribed from the May/June 2024 Paper 22 PDFs below. Answers are the
// letters in their published mark schemes. Explanations are for self-study.
const questions = [
  {
    code: '0625', number: 3,
    text: 'An astronaut of mass 80 kg is standing on a planet with gravitational field strength g = 3.8 N/kg. What is the weight of the astronaut on this planet?',
    options: ['780 N', '300 N', '210 N', '21 N'], key: 'B',
    explanation: 'Weight = mass × gravitational field strength. 80 × 3.8 = 304 N, which rounds to 300 N.',
  },
  {
    code: '0610', number: 1,
    text: 'Which process is carried out by all organisms?',
    options: ['Growth', 'Photosynthesis', 'Sexual reproduction', 'Transpiration'], key: 'A',
    explanation: 'All organisms grow. Many organisms reproduce asexually, and only some carry out photosynthesis or transpiration.',
  },
  {
    code: '0620', number: 1,
    text: 'Which gas has the slowest rate of diffusion?',
    options: ['H₂', 'NH₃', 'CH₄', 'CO₂'], key: 'D',
    explanation: 'At the same temperature, heavier molecules diffuse more slowly. CO₂ has the largest relative molecular mass, 44.',
  },
  {
    code: '0625', number: 4,
    text: 'A sealed container of volume 2000 cm³ contains air at high pressure. The container is placed on a top-pan balance. The balance reads 200.00 g. All the air is removed by a vacuum pump and the balance reading changes to 196.00 g. What was the density of the pressurised air?',
    options: ['0.00200 g/cm³', '0.098 g/cm³', '4.00 g/cm³', '10.2 g/cm³'], key: 'A',
    explanation: 'The air has mass 200.00 − 196.00 = 4.00 g. Divide by 2000 cm³ to get 0.00200 g/cm³.',
  },
  {
    code: '0610', number: 2,
    text: 'What is the first part of the scientific name of an organism, using the binomial system?',
    options: ['Genus', 'Group', 'Kingdom', 'Species'], key: 'A',
    explanation: 'The genus comes first and starts with a capital letter, as in Homo sapiens.',
  },
  {
    code: '0620', number: 2,
    text: 'Which statements about the position of the elements in the Periodic Table are correct?',
    statements: [
      'Elements in the same group have similar chemical properties.',
      'Elements in the same period have similar chemical properties.',
      'Elements in the same group have the same number of electron shells.',
      'Elements in the same group have the same number of outer shell electrons.',
    ],
    options: ['1 and 3', '1 and 4', '2 and 3', '2 and 4'], key: 'B',
    explanation: 'For main-group elements, the outer electrons explain the similar chemical properties within a group. The period tells you the number of occupied shells.',
  },
];

const guides = [
  ['The Complete IG Physics Revision Guide', 'the-complete-ig-physics-revision-guide'],
  ['IB Physics Revision Notes', 'ib-physics-revision-notes'],
  ['IB CS Revision Notes', 'ib-cs-revision-notes'],
  ['IB Econ Revision Notes', 'ib-econ-revision-notes'],
];

export const guestStats = [
  { label: 'Practice questions', value: String(questions.length), hint: 'Instant feedback' },
  { label: 'Past papers', value: String(guestPapers.length), hint: 'IGCSE · May/June 2024' },
  { label: 'Mark schemes', value: String(guestPapers.length), hint: 'Official answers' },
  { label: 'Revision guides', value: String(guides.length), hint: 'YKPao Review' },
];

const linkStyle = 'text-sm font-semibold text-accent-text hover:underline';
const panel = 'rounded-lg border border-line bg-surface p-5';

export function GuestPapers() {
  const tr = useTranslations();
  return (
    <section className={panel}>
      <h2 className="text-lg font-bold text-primary">{tr("IGCSE · May/June 2024")}</h2>
      <ul className="mt-2 divide-y divide-line">
        {guestPapers.map(({ subject, code }) => (
          <li key={code} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <span className="font-semibold">{tr(subject)} <span className="text-sm font-normal text-muted">{code}/22</span></span>
            <div className="flex gap-4">
              {(['qp', 'ms'] as const).map(type => (
                <a key={type} className={linkStyle} href={`/api/guest-papers/${guestFilename(code, type)}`} target="_blank" rel="noopener">
                  {type === 'qp' ? tr('Question paper') : tr('Mark scheme')}<span className="sr-only"> · {tr(subject)} (PDF)</span> ↗
                </a>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function GuestMaterials() {
  const tr = useTranslations();
  return (
    <section className={panel}>
      <h2 className="text-lg font-bold text-primary">{tr("Shared notes · YKPao Review")}</h2>
      <ul className="mt-2 divide-y divide-line">
        {guides.map(([title, slug]) => (
          <li key={slug}><a href={`https://review.ykpao.com/archives/${slug}`} target="_blank" rel="noopener noreferrer"
            className={`flex justify-between gap-3 py-4 ${linkStyle}`}>{tr(title)}<span aria-hidden>↗</span></a></li>
        ))}
      </ul>
    </section>
  );
}

export type GuestAnswers = Record<number, string>;

function GuestPractice({ answers, onAnswer }: { answers: GuestAnswers; onAnswer: (answers: GuestAnswers) => void }) {
  const tr = useTranslations();
  const answered = Object.keys(answers).length;
  const correct = questions.filter((q, i) => answers[i] === q.key).length;
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{answered} {tr("of")} {questions.length} {tr("answered ·")} {correct} {tr("correct")}</span>
        {answered > 0 && <button className={linkStyle} onClick={() => onAnswer({})}>{tr("Start over")}</button>}
      </div>
      {questions.map((q, i) => (
        <section key={i} className={panel}>
          <h2 className="font-semibold">{tr(guestPapers.find(p => p.code === q.code)?.subject)} · {q.code}/22 · {tr("Question")} {q.number}</h2>
          <p className="mt-3">{q.text}</p>
          {q.statements && <ol className="mt-3 list-decimal space-y-1 pl-6 text-sm">{q.statements.map(s => <li key={s}>{s}</li>)}</ol>}
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {q.options.map((option, index) => {
              const letter = 'ABCD'[index];
              return (
                <button key={letter} aria-pressed={answers[i] === letter}
                  onClick={() => onAnswer({ ...answers, [i]: letter })}
                  className="rounded-md border border-line px-4 py-3 text-left text-sm hover:bg-surface-hover aria-pressed:border-accent aria-pressed:bg-accent-subtle aria-pressed:text-accent-text">
                  <strong className="mr-3">{letter}</strong>{option}
                </button>
              );
            })}
          </div>
          <div role="status">
            {answers[i] && <p className="mt-4 text-sm text-secondary">
              <strong>{answers[i] === q.key ? tr('Correct!') : tr('Incorrect.')} {tr("Answer")} {q.key}. </strong>{tr(q.explanation)}
            </p>}
          </div>
        </section>
      ))}
    </>
  );
}

const views = {
  study: ['Study', 'Choose a revision guide, then test yourself with a past paper.', 'build a personal study plan'],
  practice: ['Practice', 'IGCSE · May/June 2024 · Paper 22. Select an answer to check it. Your answers clear on reload.', 'browse the full question bank and save your progress'],
  materials: ['Materials', 'Open a revision guide on YKPao Review in a new tab.', 'access the full library and school resources'],
  'mock-exams': ['Mock Exams', 'Try a full paper under exam conditions. Set a 45-minute timer, then check your work with the mark scheme.', 'generate a custom timed exam'],
  discussions: ['Discussion Board', 'School discussions are private.', 'read and join discussions'],
  papers: ['Past Papers', 'Open a complete question paper or its mark scheme as a PDF.', 'browse the full archive'],
};

type GuestView = { tab: 'practice'; answers: GuestAnswers; onAnswer: (answers: GuestAnswers) => void }
  | { tab: Exclude<MainTab, 'dashboard' | 'practice'> | 'papers' };

export default function GuestPreview(props: GuestView) {
  const tr = useTranslations();
  const [title, description, action] = views[props.tab];
  return (
    <div className="h-full overflow-y-auto p-6 md:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <PageHeader title={tr(title)} description={tr(description)} />
        {props.tab === 'practice' && <GuestPractice answers={props.answers} onAnswer={props.onAnswer} />}
        {(props.tab === 'materials' || props.tab === 'study') && <GuestMaterials />}
        {['papers', 'mock-exams', 'study'].includes(props.tab) && <GuestPapers />}
        <p className="text-sm text-secondary">
          <Link className={linkStyle} href="/auth/login">{tr("Sign in")}</Link>
          {tr(' or ')}
          <Link className={linkStyle} href="/auth/signup">{tr("create an account")}</Link>
          {tr(' to ')}{tr(action)}{tr.locale === 'en' ? '.' : '。'}
        </p>
      </div>
    </div>
  );
}
