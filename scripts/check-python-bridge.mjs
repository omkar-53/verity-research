import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { pythonPlan, pythonRequest } from '../server/python-client.mjs';

const listener = createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const env = { PYTHON_ENGINE_URL: 'http://127.0.0.1:' + port, PYTHON_ENGINE_TOKEN: randomBytes(32).toString('hex') };
const child = spawn(process.env.PYTHON_EXECUTABLE || resolve('research_engine/.venv/bin/python'),
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
  { cwd: resolve('research_engine'), env: { ...process.env, ...env }, stdio: 'ignore' });
let failure;
child.on('error', (error) => { failure = error; });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (failure || child.exitCode !== null) throw failure || Error('Python server exited');
    try { ready = (await fetch(env.PYTHON_ENGINE_URL + '/health')).ok; } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw Error('Python server did not start');
  // No provider keys are passed, so this checks the deterministic planning path.
  const { plan } = await pythonPlan(env, 'Remote work improves employee productivity', null);
  if (plan.questions.length !== 3) throw Error('Unexpected plan');
  const denied = await fetch(env.PYTHON_ENGINE_URL + '/plan', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim: plan.claim }) });
  if (denied.status !== 401) throw Error('Unauthenticated request was not rejected');
  const report = await pythonRequest(env, '/research', {
    plan: { ...plan, searchOnline: false }, uploads: [],
  });
  if (report.analysis?.verdict !== 'INSUFFICIENT_EVIDENCE' || report.evidence?.length !== 0) {
    throw Error('Unexpected report for an investigation without sources');
  }
  try {
    await pythonRequest(env, '/research', { plan: { ...plan, claim: '' } });
    throw Error('Invalid research request should fail');
  } catch (error) {
    if (error.status !== 422) throw error;
  }
  console.log('Node to FastAPI planning, authorization, report generation, and error handling passed.');
} finally {
  child.kill('SIGTERM');
}
