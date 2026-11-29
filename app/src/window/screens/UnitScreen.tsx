// Screen 3, one work unit (E-APPSIGN.W2; docs/local-app.html 'The screens'): opened from a result on
// Waits on you. What the owner can do now comes first (Open the result, What changed, Code changes),
// then keel's gate as one badge per check (K1: keel's own verdicts, never the app's), tests and review,
// the work, its history, its docs, and its review rounds folded. No button here runs a command: signing
// and merging from the app are W3's. Every value is React text, never markup, and every worker's string
// passes visible() (shared/hidden.ts): a hidden, reordering or look-alike character shows as its \u{..} mark.
import { badgeOf, gateWords } from '../../shared/badges.ts';
import type { Unit, UnitCommit } from '../../shared/contract.ts';
import { visible } from '../../shared/hidden.ts';
import { sinceText, useUnit, type ActionView } from '../hooks.ts';
import { Badge } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { Path } from '../ui/Path.tsx';
import { Row } from '../ui/Row.tsx';
import { Section } from '../ui/Section.tsx';

function Commits({ commits }: { commits: UnitCommit[] }) {
  return (
    <ul className="m-0 flex flex-col gap-half pl-xl">
      {commits.map((c) => (
        <li key={c.hash} className="text-ink">
          <span className="text-ui-sm text-ink-secondary">{`${c.hash} · ${sinceText(c.at).replace(/^since /, '')} · `}</span>
          {visible(c.subject)}
        </li>
      ))}
    </ul>
  );
}

function reviewWords(unit: Unit): string {
  const r = unit.review;
  if (r === null) return 'No review note on this tip yet.';
  if (r.verdict === null) return 'The review note on this tip does not read as a verdict.';
  return `The review says ${r.verdict}: ${r.blockers} ${r.blockers === 1 ? 'blocker' : 'blockers'}, ${r.importants} important ${r.importants === 1 ? 'finding' : 'findings'} open.`;
}

export function UnitScreen({ item, action, onBack }: { item: string; action: ActionView; onBack: () => void }) {
  const { answer, error } = useUnit(item);
  const { busy, run } = action;
  const back = (
    <div className="flex">
      <Button disabled={false} onClick={onBack}>
        Back to the list
      </Button>
    </div>
  );
  if (answer === null) {
    return (
      <div className="flex flex-col gap-xxl">
        {back}
        {error === '' ? (
          <p className="m-0 text-ink-secondary">Reading the work unit…</p>
        ) : (
          <p role="alert" className="m-0 font-medium text-problem">
            {visible(`Keel could not read the work unit. ${error}`)}
          </p>
        )}
      </div>
    );
  }
  if (!answer.found) {
    return (
      <div className="flex flex-col gap-xxl">
        {back}
        <p role="alert" className="m-0 font-medium text-problem">
          {visible(`This work unit cannot be shown: ${answer.why}.`)}
        </p>
      </div>
    );
  }
  const unit = answer.unit;
  const it = unit.item;
  const red = unit.gate.checks.filter((c) => c.verdict === 'red');
  const waived = unit.gate.checks.filter((c) => c.waivers.length > 0);
  return (
    <div className="flex flex-col gap-xxl">
      {back}
      <p className="m-0 text-ink">{visible(`${it.wu ?? ''} · ${unit.item.branch ?? ''} · tip ${unit.tip.slice(0, 10)} · ${it.why}`)}</p>

      <Section title="What you can do now">
        <Row
          label="Read before you sign"
          actions={
            <>
              <Button disabled={busy} onClick={() => void run({ name: 'item.open', args: { item: it.id } })}>
                Open the result
              </Button>
              <Button disabled={busy} onClick={() => void run({ name: 'item.changed', args: { item: it.id } })}>
                What changed
              </Button>
              <Button disabled={busy} onClick={() => void run({ name: 'unit.changes', args: { item: it.id } })}>
                Code changes
              </Button>
            </>
          }
        >
          <span className="text-ui-sm text-ink-secondary">Code changes opens every changed file as one page in your browser; a worker's text there is only text.</span>
        </Row>
        {it.line === null ? null : (
          <Row label="Then, in a terminal">
            <Path path={visible(it.line)} />
          </Row>
        )}
        {action.note === '' ? null : (
          <Row>
            <span role="status" className="text-ink">
              {visible(action.note)}
            </span>
          </Row>
        )}
      </Section>

      <Section title="Keel's gate">
        <Row>
          <span className="text-ink">{gateWords(unit.gate.verdict, unit.gate.problem)}</span>
          <ul aria-label="The gate's checks" className="m-0 flex flex-wrap gap-xs p-0">
            {unit.gate.checks.map((c) => {
              const b = badgeOf(c);
              return (
                <li key={c.id} className="flex">
                  <Badge tone={b.tone}>{visible(b.words)}</Badge>
                </li>
              );
            })}
          </ul>
        </Row>
        {red.flatMap((c) =>
          c.failures.map((f, i) => (
            <Row key={`${c.id}:${i}`} label={visible(`${c.id}: ${f.what}`)}>
              <Path path={visible(f.fix, true)} />
            </Row>
          )),
        )}
        {waived.map((c) => (
          <Row key={`w:${c.id}`} label={visible(`${c.id} waived`)}>
            {c.waivers.map((w, i) => (
              <span key={`${i}:${w}`} className="text-ink">
                {visible(w)}
              </span>
            ))}
          </Row>
        ))}
      </Section>

      <Section title="Tests and review">
        <Row>
          <span className="text-ink">{reviewWords(unit)}</span>
        </Row>
      </Section>

      <Section title="The work">
        <Row>
          <span className="text-ink">{`${unit.files} ${unit.files === 1 ? 'path' : 'paths'} changed, ${unit.history.length + unit.rounds.reduce((n, r) => n + r.commits.length, 0)} commits, from ${unit.base.slice(0, 10)} on ${visible(unit.target)}.`}</span>
        </Row>
      </Section>

      <Section title={`History (${unit.history.length})`}>
        <Row>{unit.history.length === 0 ? <span className="text-ink-secondary">No commit outside the review rounds.</span> : <Commits commits={unit.history} />}</Row>
      </Section>

      <Section title={`Docs (${unit.docs.length})`}>
        <Row>
          {unit.docs.length === 0 ? (
            <span className="text-ink-secondary">No doc changed.</span>
          ) : (
            <ul aria-label="The changed docs" className="m-0 flex flex-col gap-half pl-xl">
              {unit.docs.map((d) => (
                <li key={`${d.status}:${d.path}`} className="text-ink">
                  {visible(`${d.status} ${d.path}`)}
                </li>
              ))}
            </ul>
          )}
        </Row>
      </Section>

      <Section title={`Review rounds (${unit.rounds.length})`}>
        {unit.rounds.length === 0 ? (
          <Row>
            <span className="text-ink-secondary">No review round yet.</span>
          </Row>
        ) : (
          unit.rounds.map((r) => (
            <details key={r.n} className="py-row">
              <summary className="cursor-pointer font-ui text-ink">{`Round ${r.n} (${r.commits.length} ${r.commits.length === 1 ? 'commit' : 'commits'})`}</summary>
              <Commits commits={r.commits} />
            </details>
          ))
        )}
      </Section>
    </div>
  );
}
