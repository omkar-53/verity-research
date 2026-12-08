import assert from 'node:assert/strict';
import test from 'node:test';
import { createRateLimiter } from '../server/rate-limit.mjs';

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: undefined,
    set(name, value) { this.headers[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('rate limit allows the configured number of requests then returns Retry-After', () => {
  let time = 1000;
  const limit = createRateLimiter({ limit: 2, windowMs: 60000, now: () => time });
  const request = { ip: '203.0.113.4' };

  for (let i = 0; i < 2; i += 1) {
    const res = response();
    let continued = false;
    limit(request, res, () => { continued = true; });
    assert.equal(continued, true);
    assert.equal(res.headers['RateLimit-Remaining'], String(1 - i));
  }

  const blocked = response();
  let continued = false;
  limit(request, blocked, () => { continued = true; });
  assert.equal(continued, false);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers['Retry-After'], '60');
  assert.match(blocked.body.error, /request limit/i);

  time += 60000;
  const reset = response();
  limit(request, reset, () => { continued = true; });
  assert.equal(continued, true);
});

test('rate limit tracks separate keys independently', () => {
  const limit = createRateLimiter({ limit: 1, windowMs: 60000 });
  for (const ip of ['203.0.113.4', '203.0.113.5']) {
    let continued = false;
    limit({ ip }, response(), () => { continued = true; });
    assert.equal(continued, true);
  }
});
