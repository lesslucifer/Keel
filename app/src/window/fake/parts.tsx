// The parts page (E-DESIGNSYS.W4): browser mode's ?page=parts. Every part with specimens, under its name,
// one box per state (data-specimen="<Part>:<state>"); then, only while a ui/ file has no specimens, those
// files listed as "No contract yet (waived)" (with every part built the section is not drawn). The shots
// run's empty check reads each box: an empty one is a red. Never part of the shipped page (only
// browser.tsx, the selftest fixture and the tests import it).
import { SPECIMENS, type Specimen } from './specimens.tsx';

/** Every part file's name, from src/window/ui/ - the glob's keys, never the modules (nothing is loaded). */
const UI_FILES = Object.keys(import.meta.glob('../ui/*.tsx'))
  .map((path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.tsx$/, ''))
  .sort();

/** The width of a box by its span in cells: whole class strings, a lookup. */
const WIDTH = { 1: 'w-cell', 2: 'w-cell2', 3: 'w-cell3', 4: 'w-full' } as const;

function Box({ part, specimen }: { part: string; specimen: Specimen }) {
  return (
    <figure className={`m-0 flex flex-col gap-xs ${WIDTH[specimen.span ?? 1]}`}>
      <figcaption className="text-legal text-ink-secondary">{specimen.state}</figcaption>
      <div data-specimen={`${part}:${specimen.state}`} className="relative flex flex-1 items-start overflow-hidden rounded-card border border-line bg-card px-md py-md">
        {specimen.draw()}
      </div>
    </figure>
  );
}

export function PartsPage({ specimens = SPECIMENS }: { specimens?: Readonly<Record<string, readonly Specimen[]>> }) {
  const built = Object.keys(specimens)
    .filter((name) => (specimens[name] ?? []).length > 0)
    .sort();
  const waived = UI_FILES.filter((name) => !built.includes(name));
  return (
    <div className="mx-auto flex w-full max-w-column flex-col gap-huge px-xxl py-xxl">
      <h1 className="m-0 font-serif text-heading font-regular text-ink">Parts</h1>
      <nav aria-label="Parts" className="flex flex-wrap gap-lg text-ui-sm text-ink-secondary">
        {built.map((name) => (
          <a key={name} href={`#part-${name}`} className="text-ink-secondary hover:text-ink">
            {name}
          </a>
        ))}
      </nav>
      {built.map((name) => (
        <section key={name} id={`part-${name}`} aria-label={name} className="flex flex-col gap-md">
          <h2 className="m-0 border-0 border-b border-line pb-xs font-serif text-section font-regular text-ink">{name}</h2>
          <div className="flex flex-wrap gap-x-md gap-y-lg">
            {(specimens[name] ?? []).map((specimen) => (
              <Box key={specimen.state} part={name} specimen={specimen} />
            ))}
          </div>
        </section>
      ))}
      {waived.length > 0 ? (
        <section aria-label="No contract yet (waived)" className="flex flex-col gap-sm">
          <h2 className="m-0 font-serif text-section font-regular text-ink">No contract yet (waived)</h2>
          <ul className="m-0 flex flex-col divide-y divide-line rounded-card border border-edge bg-card px-xl py-half">
            {waived.map((name) => (
              <li key={name} className="py-row text-ink">
                {name}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
