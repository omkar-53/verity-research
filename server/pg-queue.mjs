// A small durable, single-concurrency research queue backed by the same
// Postgres database as investigations. Leases let another instance recover
// work after a process crash without requiring a separate Redis service.
export async function createResearchQueue(db, name, processRun) {
  await db.query(`CREATE TABLE IF NOT EXISTS research_jobs (
    run uuid PRIMARY KEY,
    queue_name text NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz,
    finished_at timestamptz
  )`);
  await db.query('CREATE INDEX IF NOT EXISTS research_jobs_ready ON research_jobs(queue_name, available_at) WHERE finished_at IS NULL');
  let closed = false;
  let active = null;
  async function enqueue(run) {
    await db.query(`INSERT INTO research_jobs(run,queue_name) VALUES($1,$2)
      ON CONFLICT(run) DO NOTHING`, [run, name]);
  }
  async function tick() {
    const { rows: [job] } = await db.query(`UPDATE research_jobs SET
      attempts=attempts+1, lease_until=now()+interval '90 seconds'
      WHERE run=(SELECT run FROM research_jobs WHERE queue_name=$1
        AND finished_at IS NULL AND available_at<=now()
        AND (lease_until IS NULL OR lease_until<now())
        ORDER BY available_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING run,attempts`, [name]);
    if (!job) return;
    const heartbeat = setInterval(() => db.query(`UPDATE research_jobs SET
      lease_until=now()+interval '90 seconds' WHERE run=$1 AND attempts=$2 AND finished_at IS NULL`,
      [job.run, job.attempts]).catch((error) => console.error('Research lease:', error.message)), 20000);
    heartbeat.unref();
    try {
      await processRun(job.run, job.attempts);
      await db.query('UPDATE research_jobs SET finished_at=now(),lease_until=NULL WHERE run=$1 AND attempts=$2', [job.run, job.attempts]);
    } catch (error) {
      console.error('Research job:', error.message);
      await db.query(`UPDATE research_jobs SET lease_until=NULL,
        available_at=now()+interval '5 seconds',
        finished_at=CASE WHEN attempts>=2 THEN now() ELSE NULL END WHERE run=$1 AND attempts=$2`, [job.run, job.attempts]);
    } finally {
      clearInterval(heartbeat);
    }
  }
  function poll() {
    if (closed || active) return;
    active = tick()
      .catch((error) => console.error('Research queue:', error.message))
      .finally(() => { active = null; });
  }
  const timer = setInterval(poll, 2000);
  timer.unref();
  poll();
  return { name, enqueue, close: async () => {
    closed = true;
    clearInterval(timer);
    await active;
  } };
}
