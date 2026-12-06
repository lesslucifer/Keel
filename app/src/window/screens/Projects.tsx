// Screen 6, Projects (docs/local-app.html 'The screens'): the one project with Remove, or Add when
// there is none; keel, git and claude each with its path, its source, its problem, Choose and, when
// set in Keel, Use the PATH; where the PATH came from; the test alert; the version at the foot. W6: the
// project's list field (6.4, the counts, each a way to Waits on you; 6.5, when Keel last saw a change). Each
// control sends one request through useAction; while one runs every control is off. Every value is
// React text, never markup. The look is mx3a (the owner's choice, 2026-11-22): white cards on
// hairlines, one solid black pill at most per card, every other action an outline pill, states in
// words on a badge whose colour only repeats them, problems in words in the problem colour. E-APPLIVE.W2:
// the Router card (RouterRow), the app's router with Start, Reconnect and Stop.

import type { AppState, Tool, ToolState, View } from '../../shared/contract.ts';
import { TOOL_NAMES } from '../../shared/contract.ts';
import { useState } from 'react';
import { routerCard, type RouterButton } from '../../shared/router.ts';
import { sinceText, useRouter, type ActionView } from '../hooks.ts';
import { Badge, type Tone } from '../ui/Badge.tsx';
import { Button } from '../ui/Button.tsx';
import { Path } from '../ui/Path.tsx';
import { Row } from '../ui/Row.tsx';
import { Section } from '../ui/Section.tsx';

const SOURCE: Record<ToolState['source'], { words: string; tone: Tone }> = {
  set: { words: 'set in Keel', tone: 'set' },
  path: { words: 'found on the PATH', tone: 'found' },
  missing: { words: 'missing', tone: 'missing' },
};

function ToolRow({ tool, t, action }: { tool: Tool; t: ToolState; action: ActionView }) {
  const { busy, run } = action;
  return (
    <Row
      label={tool}
      actions={
        <>
          <Button disabled={busy} onClick={() => void run({ name: 'settings.choose', args: { tool } })}>
            Choose…
          </Button>
          {t.source === 'set' ? (
            <Button disabled={busy} onClick={() => void run({ name: 'settings.reset', args: { tool } })}>
              Use the PATH
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-xs">
        <Badge tone={SOURCE[t.source].tone}>{SOURCE[t.source].words}</Badge>
        {t.path === null ? <span className="text-ui-sm text-ink-secondary">not found</span> : <Path path={t.path} />}
      </div>
      {t.problem === null ? null : <span className="font-medium text-problem">{t.problem}</span>}
    </Row>
  );
}

/** Fields 6.4 and 6.5: how many wait on you, are a worker's and are sent, each a way to the list; and when Keel last saw a change. */
function ListField({ waiting, onShowWaits }: { waiting: View | null; onShowWaits: () => void }) {
  const counts = waiting === null || waiting.project === null ? null : waiting.counts;
  const last = waiting?.changedAt == null ? '' : sinceText(waiting.changedAt).replace(/^since /, '');
  // E-APPTALK.W1, A21: while Items leads (the router's store holds an item, as App decides), the field counts the
  // router's items that wait on you, as the top bar's Items (n) does; the git list's other two counts are not shown.
  const live = counts !== null && waiting !== null && waiting.live.present ? waiting.live.waiting : null;
  return (
    <Row label="The list">
      {counts === null ? (
        <span className="text-ink-secondary">Not read yet.</span>
      ) : live !== null ? (
        <div className="flex flex-wrap gap-xs">
          <Button disabled={false} onClick={onShowWaits}>{`${live} wait on you`}</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-xs">
          <Button disabled={false} onClick={onShowWaits}>{`${counts.yours} wait on you`}</Button>
          <Button disabled={false} onClick={onShowWaits}>{`${counts.notYours} not yours`}</Button>
          <Button disabled={false} onClick={onShowWaits}>{`${counts.sent} sent`}</Button>
        </div>
      )}
      {last === '' ? null : <span className="text-ui-sm text-ink-secondary">{`Last change seen ${last}`}</span>}
    </Row>
  );
}

const ROUTER_BUTTON: Record<RouterButton, { words: string; request: 'router.start' | 'router.status' | 'router.stop' | 'router.stop-outside' }> = {
  start: { words: 'Start router', request: 'router.start' },
  reconnect: { words: 'Reconnect', request: 'router.status' },
  stop: { words: 'Stop router…', request: 'router.stop' },
  'stop-outside': { words: 'Stop the outside router…', request: 'router.stop-outside' },
};

/**
 * E-APPLIVE.W2, the Router card: the app's router for the listed project, its state in words on a badge,
 * and its buttons. Start router is the card's one solid pill, off while any router runs; Stop router and
 * Stop the outside router ask in a dialog from the main part first; Reconnect asks the host again. On
 * launch the card reads the router by itself, so a router Keel started before is found again.
 */
function RouterRow({ project, action }: { project: string; action: ActionView }) {
  const { info, refresh } = useRouter(project);
  const [starting, setStarting] = useState(false);
  const card = routerCard(info, starting);
  const press = async (b: RouterButton) => {
    if (b === 'start') setStarting(true);
    try {
      await action.run({ name: ROUTER_BUTTON[b].request, args: { project } });
    } finally {
      if (b === 'start') setStarting(false);
      refresh();
    }
  };
  return (
    <Row
      label="Router"
      actions={
        card.buttons.length === 0 ? null : (
          <>
            {card.buttons.map((b) => (
              <Button key={b} kind={b === 'start' ? 'primary' : 'plain'} disabled={action.busy} onClick={() => void press(b)}>
                {ROUTER_BUTTON[b].words}
              </Button>
            ))}
          </>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-xs">
        <Badge tone={card.tone}>{card.badge}</Badge>
        <span className="text-ink">{card.line}</span>
      </div>
    </Row>
  );
}

export function Projects({ state, action, error, waiting = null, onShowWaits = () => undefined }: { state: AppState; action: ActionView; error: string; waiting?: View | null; onShowWaits?: () => void }) {
  const { busy, run, note } = action;
  const project = state.projects[0];
  return (
    <div className="flex flex-col gap-xxl">
      <Section title="Project">
        {project === undefined ? (
          <Row
            actions={
              <Button kind="primary" disabled={busy} onClick={() => void run({ name: 'projects.add', args: {} })}>
                Add a project…
              </Button>
            }
          >
            <span className="text-body-lg font-ui text-ink">No project yet.</span>
            <span className="text-ink-secondary">Add the main checkout of a repository set up for Keel.</span>
          </Row>
        ) : (
          <Row
            actions={
              <Button disabled={busy} onClick={() => void run({ name: 'projects.remove', args: { project: project.id } })}>
                Remove from the list
              </Button>
            }
          >
            <span className="text-body-lg font-ui text-ink">{project.name}</span>
            <Path path={project.path} />
          </Row>
        )}
        {project?.warning === undefined ? null : (
          <Row
            label="Not gated"
            actions={
              <Button disabled={busy} onClick={() => void run({ name: 'terminal.hooks', args: { project: project.id } })}>
                Open the terminal…
              </Button>
            }
          >
            <span className="font-medium text-problem">{project.warning}</span>
            <span className="text-ink-secondary">Git does not run Keel's hooks here, so Keel's gate does not. The terminal opens with keel hooks install typed, and --force added where another tool's hooks are in the way (it replaces them); read it and press Return yourself.</span>
          </Row>
        )}
        {project === undefined ? null : <ListField waiting={waiting} onShowWaits={onShowWaits} />}
        {project === undefined ? null : <RouterRow project={project.id} action={action} />}
      </Section>

      <Section title="Tools">
        {TOOL_NAMES.map((tool) => (
          <ToolRow key={tool} tool={tool} t={state.tools[tool]} action={action} />
        ))}
      </Section>

      <Section title="PATH">
        <div className="flex flex-col gap-xs py-row">
          {state.path.source === 'login-shell' ? (
            <span className="text-ink">From your login shell.</span>
          ) : (
            <span className="font-medium text-problem">{`A fallback: ${(state.path.reason ?? 'no reason given').replace(/\.$/, '')}.`}</span>
          )}
          <details className="text-ink-secondary">
            <summary className="cursor-pointer font-ui text-ui-sm">The folders ({state.path.entries.length})</summary>
            <ol className="m-0 flex flex-col gap-half pl-xl pt-xs">
            {state.path.entries.map((entry, i) => (
                <li key={`${i}:${entry}`}>
                  <Path path={entry} />
                </li>
              ))}
            </ol>
          </details>
        </div>
      </Section>

      <Section title="Alerts">
        <Row
          actions={
            <Button disabled={busy} onClick={() => void run({ name: 'alert.test', args: {} })}>
              Send a test alert
            </Button>
          }
        >
          <span className="text-ink-secondary">Shows one macOS alert from Keel, to check that alerts reach you.</span>
        </Row>
      </Section>

      <div className="flex flex-col gap-half px-half">
        {note === '' ? null : (
          <p role="status" className="m-0 text-ink">
            {note}
          </p>
        )}
        {error === '' ? null : (
          <p role="alert" className="m-0 font-medium text-problem">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
