// Starts the app with an empty database of its own, on its own port.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export async function serve(port, vars = {}, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'wb-'));
  const p = spawn('node_modules/.bin/wrangler', ['dev', '--port', String(port), '--local-upstream', `localhost:${port}`, '--upstream-protocol', 'http', '--inspector-port', String(port + 1000), '--persist-to', dir, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]), ...args], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { log += d; });
  const base = `http://localhost:${port}`, stop = () => { try { process.kill(-p.pid); } catch { /* already gone */ } };
  process.on('exit', stop);
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/me`)).ok) return { base, stop, dir, log: () => log }; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
  stop(); throw new Error(`server did not start\n${log}`);
}
