import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const children = [];
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  // Let Node drain the research queue while its Python service is still alive.
  const web = children.find(child => child.role === 'web');
  if (!web || web.exitCode !== null || web.signalCode !== null) {
    for (const child of children) child.kill('SIGTERM');
    return;
  }
  web.once('exit', () => {
    for (const child of children) if (child !== web) child.kill('SIGTERM');
  });
  web.kill('SIGTERM');
}

function launch(role, executable, args, options) {
  const child = spawn(executable, args, { stdio: 'inherit', ...options });
  child.role = role;
  children.push(child);
  child.on('error', (error) => { console.error(role, error.message); stop(1); });
  child.on('exit', (code) => { if (!stopping) stop(code || 1); });
}

process.once('SIGTERM', () => stop(0));
process.once('SIGINT', () => stop(0));

const env = { ...process.env };
try {
  if (env.VERITY_RESEARCH_ENGINE === 'node') {
    delete env.PYTHON_ENGINE_URL;
  } else if (!env.PYTHON_ENGINE_URL) {
    env.PYTHON_ENGINE_URL = 'http://127.0.0.1:8001';
    env.PYTHON_ENGINE_TOKEN = randomBytes(32).toString('hex');
    env.ENGINE_MODEL_PLANNING ||= 'off';
    launch('engine', '/opt/verity-python/bin/python', [
      '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8001',
    ], { cwd: '/app/research_engine', env });
    const deadline = Date.now() + 20_000;
    let ready = false;
    while (!stopping && Date.now() < deadline) {
      try {
        ready = (await fetch(env.PYTHON_ENGINE_URL + '/health', { signal: AbortSignal.timeout(1000) })).ok;
      } catch {}
      if (ready) break;
      await delay(200);
    }
    if (!ready && !stopping) throw new Error('Python research engine did not start.');
  }
  if (!stopping) launch('web', process.execPath, ['server/start.mjs'], { env });
} catch (error) {
  console.error(error.message);
  stop(1);
}
