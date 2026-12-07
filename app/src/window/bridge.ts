// The window's one way to the main part, and the one reader of window.keel. A screen never touches
// the bridge itself: it gets it from useBridge(), which answers the bridge a BridgeProvider was
// given (a test's stub, the browser mode's fake) or else the preload's window.keel. ask and onPush
// take that bridge. Typed from the wire contract.

import { createContext, createElement, useContext, type ReactNode } from 'react';
import type { Answer, PushEvent, Replies, RequestName, Tool } from '../shared/contract.ts';
import type { KeelBridge } from '../preload/bridge.ts';

export type { KeelBridge };

/** Each request's arguments, as the contract's slots take them. */
export interface Args {
  'state.get': Record<string, never>;
  'projects.add': Record<string, never>;
  'projects.remove': { project: string };
  'settings.choose': { tool: Tool };
  'settings.reset': { tool: Tool };
  'alert.test': Record<string, never>;
  'waiting.get': Record<string, never>;
  'item.open': { item: string };
  'item.mark': { item: string; sent: 'yes' | 'no' };
  'item.changed': { item: string };
  'unit.get': { item: string };
  'unit.changes': { item: string };
  'run.sign': { item: string };
  'run.waive': { item: string; reason: string };
  'run.waive-confirm': { item: string; reason: string; code: string };
  'run.accept': { item: string; code: string };
  'run.merge': { item: string };
  'run.push': { item: string };
  'run.commit': { item: string; message: string };
  'run.stop': { project: string; run?: string };
  'run.get': Record<string, never>;
  'terminal.open': { item: string };
  'terminal.project': { project: string };
  'terminal.hooks': { project: string };
  'terminal.handoff': { project: string };
  'terminal.get': Record<string, never>;
  'terminal.dock': { tab: string; x: string; y: string; width: string; height: string };
  'terminal.close': { tab: string };
  'terminal.focus': { tab: string };
  'link.open': { link: string };
  'router.status': { project: string };
  'router.start': { project: string };
  'router.stop': { project: string };
  'router.stop-outside': { project: string };
  'live.act': { item: string; action: string; choice?: string; text?: string; hash?: string };
  'live.copy': { item: string; action: string; choice?: string; text?: string };
  'live.link': { item: string; index: string };
  'router.messages': { project: string };
  'live.message': { project: string; text: string };
  'live.copy-message': { project: string; message: string };
  'router.inbox': { project: string; file: string };
  'history.list': { project: string; range: string; kind: string; text?: string; limit: string };
  'history.item': { project: string; item: string };
  'history.link': { project: string; item: string; index: string };
  'workers.attach': { project: string; name: string };
}

/** One request with its arguments, as a value a button can hold. */
export type Request = { [N in RequestName]: { name: N; args: Args[N] } }[RequestName];

const BridgeContext = createContext<KeelBridge | null>(null);

/** Hands `bridge` to every screen below it; with none, the screens use the preload's window.keel. */
export function BridgeProvider({ bridge, children }: { bridge?: KeelBridge; children?: ReactNode }) {
  return createElement(BridgeContext.Provider, { value: bridge ?? null }, children);
}

/** The bridge the screens ask through: the provided one, else window.keel; neither is an error. */
export function useBridge(): KeelBridge {
  const provided = useContext(BridgeContext);
  if (provided !== null) return provided;
  const exposed = (globalThis as { keel?: KeelBridge }).keel;
  if (exposed === undefined) throw new Error('no bridge: no BridgeProvider was given one and there is no window.keel (the page runs outside Keel)');
  return exposed;
}

/** Whether this page has the preload's bridge: a native app window, not browser mode (which hands one to BridgeProvider). */
export function hasNativeBridge(): boolean {
  return (globalThis as { keel?: KeelBridge }).keel !== undefined;
}

/** Ask the main part; the answer is its value, a refusal (nothing ran) or a failure. */
export function ask<N extends RequestName>(bridge: KeelBridge, name: N, args: Args[N]): Promise<Answer<Replies[N]>> {
  return bridge.ask(name, args as Record<string, string>) as Promise<Answer<Replies[N]>>;
}

/** Call `callback` on each `event` the main part pushes; returns the unsubscribe. */
export function onPush(bridge: KeelBridge, event: PushEvent, callback: () => void): () => void {
  return bridge.on(event, () => callback());
}
