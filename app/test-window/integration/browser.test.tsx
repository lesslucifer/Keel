// The browser mode's entry against the fake: ?state= picks the scenario, the page says it runs on
// fixtures, and the board under it shows the scenario's project.
import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { BrowserApp } from '../../src/window/browser.tsx';
import { SCENARIO_NAMES } from '../../src/window/fake/fixtures.ts';

test('?state=no-project draws the board under the banner: the left pane says No project and offers Add project', async () => {
  render(<BrowserApp search="?state=no-project" />);
  expect(screen.getByText('Browser mode: fixtures, not your Mac')).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'No project' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add project' })).toBeInTheDocument();
});

test('no ?state= draws the default, one project: the board names the fixture project and holds its root cards', async () => {
  render(<BrowserApp search="" />);
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect((await screen.findAllByRole('button', { name: /^(Epic|Work unit|Step|Item) / })).length).toBe(6);
});

test('the page says it runs on fixtures, names the scenario and links each one', async () => {
  render(<BrowserApp search="?state=tool-missing" />);
  expect(screen.getByText('Browser mode: fixtures, not your Mac')).toBeInTheDocument();
  const nav = screen.getByRole('navigation', { name: 'Fixture states' });
  for (const name of SCENARIO_NAMES) {
    const link = within(nav).getByRole('link', { name });
    expect(link).toHaveAttribute('href', `?state=${name}`);
  }
  expect(within(nav).getByRole('link', { name: 'tool-missing' })).toHaveAttribute('aria-current', 'page');
});

test('?page=parts draws the parts page in place of the banner and the app', () => {
  render(<BrowserApp search="?page=parts" />);
  expect(screen.getByRole('heading', { level: 1, name: 'Parts' })).toBeInTheDocument();
  expect(screen.queryByText('Browser mode: fixtures, not your Mac')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Screens' })).not.toBeInTheDocument();
});

test('any other ?page draws the board, and the banner\'s Parts link keeps the forced world', async () => {
  render(<BrowserApp search="?page=nope&scheme=dark" />);
  expect(await screen.findByRole('heading', { name: 'keel' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Parts' })).toHaveAttribute('href', '?page=parts&scheme=dark');
});

test('?scheme=dark and ?scheme=light force one world on the page\'s root; no ?scheme= follows the Mac', () => {
  const { unmount } = render(<BrowserApp search="?state=tool-missing&scheme=dark" />);
  expect(document.documentElement.dataset.scheme).toBe('dark');
  unmount();
  render(<BrowserApp search="?scheme=light" />).unmount();
  expect(document.documentElement.dataset.scheme).toBe('light');
  render(<BrowserApp search="?scheme=sepia" />);
  expect(document.documentElement.dataset.scheme).toBeUndefined();
});

test('the appearance links keep the scenario, and the scenario links keep the forced world', () => {
  render(<BrowserApp search="?state=tool-missing&scheme=dark" />);
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Follow the Mac' })).toHaveAttribute('href', '?state=tool-missing');
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=tool-missing&scheme=light');
  expect(within(looks).getByRole('link', { name: 'Dark' })).toHaveAttribute('aria-current', 'page');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&scheme=dark');
});

test('the view links pick a waiting view and keep the scenario and the forced world; every other link keeps the view', () => {
  render(<BrowserApp search="?state=tool-missing&view=every-kind&scheme=dark" />);
  const views = screen.getByRole('navigation', { name: 'Fixture views' });
  expect(within(views).getByRole('link', { name: 'every-kind' })).toHaveAttribute('aria-current', 'page');
  expect(within(views).getByRole('link', { name: 'its own view' })).toHaveAttribute('href', '?state=tool-missing&scheme=dark');
  expect(within(views).getByRole('link', { name: 'not-heard' })).toHaveAttribute('href', '?state=tool-missing&view=not-heard&scheme=dark');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&view=every-kind&scheme=dark');
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=tool-missing&view=every-kind&scheme=light');
});

test('the router links pick a router state and keep the scenario, the view and the forced world; every other link keeps the router', () => {
  render(<BrowserApp search="?state=one-project&view=not-heard&router=running&scheme=dark" />);
  const routers = screen.getByRole('navigation', { name: 'Fixture routers' });
  expect(within(routers).getAllByRole('link').map((a) => a.textContent)).toEqual(['router not-running', 'router running', 'router stopped', 'router could-not-start', 'router lost', 'router outside']);
  expect(within(routers).getByRole('link', { name: 'router running' })).toHaveAttribute('aria-current', 'page');
  expect(within(routers).getByRole('link', { name: 'router lost' })).toHaveAttribute('href', '?state=one-project&view=not-heard&router=lost&scheme=dark');
  expect(within(routers).getByRole('link', { name: 'router not-running' })).toHaveAttribute('href', '?state=one-project&view=not-heard&scheme=dark');
  const states = screen.getByRole('navigation', { name: 'Fixture states' });
  expect(within(states).getByRole('link', { name: 'no-project' })).toHaveAttribute('href', '?state=no-project&view=not-heard&router=running&scheme=dark');
  const views = screen.getByRole('navigation', { name: 'Fixture views' });
  expect(within(views).getByRole('link', { name: 'its own view' })).toHaveAttribute('href', '?state=one-project&router=running&scheme=dark');
  const looks = screen.getByRole('navigation', { name: 'Appearance' });
  expect(within(looks).getByRole('link', { name: 'Light' })).toHaveAttribute('href', '?state=one-project&view=not-heard&router=running&scheme=light');
});

test('with no router named the default link, not running, is the current one, and an unknown router is the default', () => {
  render(<BrowserApp search="?router=<b>x</b>" />);
  const routers = screen.getByRole('navigation', { name: 'Fixture routers' });
  expect(within(routers).getByRole('link', { name: 'router not-running' })).toHaveAttribute('aria-current', 'page');
});
