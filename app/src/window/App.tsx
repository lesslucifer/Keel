// The window: the Board over the main part's state. Light and dark follow the Mac.

import { useAppState } from './hooks.ts';
import { Board } from './screens/Board.tsx';

export function App() {
  return <Board app={useAppState()} />;
}
