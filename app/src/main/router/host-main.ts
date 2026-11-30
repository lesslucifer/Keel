// The host's entry (E-APPLIVE.W2): run as a detached process with its config as its one argument -
// by the app as process.execPath with ELECTRON_RUN_AS_NODE=1 on the built router-host.cjs, by the
// probe and the tests as node on this file. It exits with claude's exit code.
import { parseConfig, runHost } from './host.ts';

const cfg = parseConfig(process.argv[2]);
process.on('SIGHUP', () => {});
runHost(cfg).then((code) => process.exit(code ?? 1), (e: unknown) => {
  console.error(e);
  process.exit(1);
});
