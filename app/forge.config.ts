// Electron Forge: Vite builds the main part, the preload and the window; the packager makes Keel.app
// and signs it (KEEL_SIGN_IDENTITY, ad-hoc by default: the plan's signing ladder); the fuses plugin
// flips the fuses before the signature; the zip maker wraps it for darwin. W5: node-pty is copied in
// (packageAfterCopy) and kept outside the asar, its spawn-helper executable. Every value comes from
// src/build/package-options.ts, which a node test pins.

import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion, type FuseV1Config } from '@electron/fuses';
import { FUSES, PACKAGER, signOptions, osxSignOptions, type FuseName } from './src/build/package-options.ts';
import { ASAR_UNPACK, copyNodePty } from './src/build/native.ts';
import { NODE_RUNTIME_DIR, NODE_RUNTIME_NAME, prepareNodeRuntime } from './src/build/node-runtime.ts';
import { bundleFolder, prepareKeelBundle } from './src/build/keel-bundle.ts';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// B1 (the owner's ruling of 2026-12-01): the router host runs on a pinned Node shipped as Resources/node. The
// prePackage hook (packaging only, never pnpm start) copies and checks it (version, sha256) for the arch being
// built; KEEL_NODE_RUNTIME may name another copy of the same bytes. The signer signs it with the app
// (perFileSign: NODE_ENTITLEMENTS).
const appRoot = path.dirname(fileURLToPath(import.meta.url));

const sign = signOptions(process.env);

// Where the packager keeps Electron's download. @electron/get no longer reads ELECTRON_CACHE itself,
// so it is passed on here: a sandboxed build sets it under $TMPDIR; unset, the user's cache folder.
const cacheRoot = process.env.ELECTRON_CACHE?.trim();

const fuses: FuseV1Config = { version: FuseVersion.V1 };
for (const [name, on] of Object.entries(FUSES) as Array<[FuseName, boolean]>) fuses[FuseV1Options[name]] = on;

const config: ForgeConfig = {
  packagerConfig: {
    name: PACKAGER.name,
    executableName: PACKAGER.executableName,
    appBundleId: PACKAGER.appBundleId,
    // E-APPSIGN.W5: node-pty (a native module and spawn-helper) stays outside the asar (src/build/native.ts).
    asar: PACKAGER.asar ? { unpack: ASAR_UNPACK } : false,
    protocols: PACKAGER.protocols.map((p) => ({ name: p.name, schemes: [...p.schemes] })),
    extraResource: [path.join(appRoot, NODE_RUNTIME_DIR, NODE_RUNTIME_NAME), bundleFolder(appRoot)],
    ...(cacheRoot ? { download: { cacheRoot } } : {}),
    // No osxNotarize: notarizing needs Apple's paid membership, rung 3, the owner's decision.
    // A failed sign fails the build, never only a warning (osxSignOptions).
    osxSign: osxSignOptions(sign),
  },
  // E-APPSIGN.W5: the Vite plugin packs .vite/ alone; node-pty's runtime files join the build here, before the asar.
  hooks: {
    prePackage: async (_config, _platform, arch) => {
      const source = process.env.KEEL_NODE_RUNTIME?.trim() || undefined;
      const out = prepareNodeRuntime(appRoot, arch, source);
      console.log(`the router host's Node: ${out} (${arch}, checked against the pin)`);
      // E-APPBUNDLE.W5: the Keel folder, written by the keel built for this arch; Resources/keel.
      const keel = prepareKeelBundle(appRoot, arch);
      console.log(`the Keel folder: ${keel} (${arch}, written by its own keel bundle write)`);
    },
    packageAfterCopy: async (_config, buildPath) => {
      const from = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
      const files = copyNodePty(from, buildPath);
      console.log(`packaged node-pty: ${files.length} files from ${from}`);
    },
  },
  makers: [new MakerZIP({}, ['darwin'])],
  plugins: [
    new VitePlugin({
      build: [
        { entry: { main: 'src/main/index.ts' }, config: 'vite.main.config.ts', target: 'main' },
        // E-APPLIVE.W2: the router's host, run detached by the app on router-host.cjs - packaged, by the Node it ships (B1).
        { entry: { 'router-host': 'src/main/router/host-main.ts' }, config: 'vite.main.config.ts', target: 'main' },
        { entry: { preload: 'src/preload/index.ts' }, config: 'vite.preload.config.ts', target: 'preload' },
        // E-APPSIGN.W4: the terminal window's own preload and page.
        { entry: { terminal_preload: 'src/preload/terminal.ts' }, config: 'vite.preload.config.ts', target: 'preload' },
      ],
      renderer: [
        { name: 'main_window', config: 'vite.renderer.config.ts' },
        { name: 'terminal_window', config: 'vite.terminal.config.ts' },
      ],
    }),
    new FusesPlugin(fuses),
  ],
};

export default config;
