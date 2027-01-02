import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { probeVersion, RTK_RESULT_PREFIX } from './provision-rtk.mjs';

const describe = error => error instanceof Error ? error.message : String(error);

async function bootstrap(modulePath) {
  let cell;
  try { cell = await import(pathToFileURL(modulePath).href); }
  catch (error) { return { failure: 'build', message: describe(error) }; }
  if (typeof cell.getRtkBinary !== 'function') return { failure: 'cell', message: 'this Nucleus build does not export getRtkBinary' };
  try {
    const managed = typeof cell.getManagedRtkPath === 'function' ? cell.getManagedRtkPath() : null;
    const existed = Boolean(managed && fs.existsSync(managed));
    const binary = await cell.getRtkBinary();
    return { managed, existed, binary, version: binary ? probeVersion(binary, process.env) : null };
  } catch (error) { return { failure: 'install-failed', message: describe(error) }; }
}

const report = await bootstrap(process.argv[2]);
process.stdout.write(`\n${RTK_RESULT_PREFIX}${JSON.stringify(report)}\n`, () => process.exit(0));
