import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { startProbe } from '../src/probe/server.ts';

const CLI = path.join(import.meta.dirname, '..', 'src', 'cli.ts');
const hasPython = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;

// Node has no pseudo-terminal of its own. Answers each prompt, then allows 5 seconds to exit.
const PTY = `
import os, pty, select, signal, sys, time
answers = sys.argv[1].split(",")
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[2], sys.argv[2:])
seen, code, end = "", None, time.time() + 20
while time.time() < end:
    if select.select([fd], [], [], 0.1)[0]:
        try:
            data = os.read(fd, 9999).decode(errors="replace")
        except OSError:
            data = ""
        seen += data
        sys.stdout.write(data); sys.stdout.flush()
        if answers and "quit:" in seen:
            time.sleep(0.3)
            os.write(fd, (answers.pop(0) + "\\r").encode())
            seen = ""
            if not answers:
                end = time.time() + 5
    done, status = os.waitpid(pid, os.WNOHANG)
    if done:
        code = os.waitstatus_to_exitcode(status)
        break
if code is None:
    os.kill(pid, signal.SIGKILL)
sys.stdout.write("\\nEXIT " + str(code))
`;

function inTerminal(answers: string, args: string[], onPrompt: () => void): Promise<string> {
  return new Promise((resolve) => {
    const p = spawn('python3', ['-c', PTY, answers, process.execPath, CLI, ...args]);
    let s = '';
    p.stdout.on('data', (d) => {
      s += d;
      if (s.includes('quit:')) onPrompt();
    });
    p.stderr.on('data', (d) => (s += d));
    p.on('close', () => resolve(s));
  });
}

test('fix exits by itself, both after q and after the problem is solved', { skip: !hasPython }, async () => {
  // One address, first with a broken server behind it, then with a healthy one.
  const broken = await startProbe({ faults: ['hostCheck421'] });
  let target = broken.port;
  const open = new Set<net.Socket>();
  const front = net.createServer((c) => {
    open.add(c);
    const u = net.connect(target, '127.0.0.1');
    c.pipe(u).pipe(c);
    c.on('error', () => u.destroy());
    u.on('error', () => c.destroy());
  });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(front.address() as net.AddressInfo).port}`;
  const healthy = await startProbe({ publicBase: base });
  const args = ['fix', `${base}/mcp`, '--allow-local', '--timeout', '1500'];
  try {
    const quit = await inTerminal(',q', args, () => {});
    assert.match(quit, /Still the same problem/);
    assert.match(quit, /EXIT 1$/, quit.slice(-600));
    const solved = await inTerminal('', args, () => {
      if (target === healthy.port) return;
      target = healthy.port;
      for (const c of open) c.destroy(); // as a restart would
    });
    assert.match(solved, /Every step worked from here/, solved.slice(-600));
    assert.match(solved, /EXIT 0$/, solved.slice(-600));
  } finally {
    front.close();
    await Promise.all([broken.close(), healthy.close()]);
  }
});
