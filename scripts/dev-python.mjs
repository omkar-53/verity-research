// Start the local Python engine and the existing Vite app together.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const python = process.env.PYTHON_EXECUTABLE || resolve('research_engine/.venv/bin/python');
if (!existsSync(python) && !process.env.PYTHON_EXECUTABLE) {
  console.error('Create research_engine/.venv and install research_engine/requirements.txt first.');
  process.exit(1);
}
const env = { ...process.env, PYTHON_ENGINE_URL: 'http://127.0.0.1:8001',
  PYTHON_ENGINE_TOKEN: randomBytes(32).toString('hex') };
const children = [
  spawn(python, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8001'], {
    cwd: resolve('research_engine'), env, stdio: 'inherit',
  }),
  spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'dev'], { env, stdio: 'inherit' }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of children) {
  child.on('error', (error) => { console.error(error.message); stop(1); });
  child.on('exit', (code) => { if (!stopping) stop(code || 0); });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
