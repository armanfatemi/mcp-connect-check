// Start one fixture and run the real CLI against it, to show what a failure
// looks like. Usage: node scripts/demo.ts <fault> [cli args...]
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startProbe, type Fault } from '../src/probe/server.ts';

const [fault, ...rest] = process.argv.slice(2);
const probe = await startProbe({ faults: fault && fault !== 'none' ? [fault as Fault] : [] });
const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.ts');
const child = spawn(process.execPath, [cli, probe.url, '--allow-local', ...rest], { stdio: 'inherit' });
child.on('exit', async (code) => {
  await probe.close();
  process.exitCode = code ?? 1;
});
