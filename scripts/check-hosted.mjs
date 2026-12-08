// Smoke test a deployed service using a guest workspace and synthetic evidence.
const base = process.env.VERITY_TEST_URL;
if (!base || !base.startsWith('https://')) throw Error('Set VERITY_TEST_URL to the HTTPS Verity deployment.');
let cookie = '';
async function api(path, method = 'GET', body) {
  const response = await fetch(new URL('/api/' + path, base), {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Free Render instances can take over 50 seconds to wake before inference starts.
    signal: AbortSignal.timeout(120000),
  });
  const setCookie = response.headers.getSetCookie().at(-1);
  if (setCookie) cookie = setCookie.split(';')[0];
  const value = await response.json();
  if (!response.ok) throw Error(path + ' HTTP ' + response.status + ': ' + (value.error || 'Unknown error'));
  return value;
}
await api('account');
const online = process.env.VERITY_TEST_ONLINE === '1';
const outcome = process.env.VERITY_TEST_OUTCOME || 'supports';
const fixtures = {
  supports: 'In this synthetic randomized engineering trial, 120 builds used the same codebase and hardware. Incremental compilation reduced median build time to 30 seconds compared with 60 seconds for a full rebuild. The difference was statistically significant.',
  contradicts: 'In this synthetic randomized engineering trial, 120 builds used the same codebase and hardware. Incremental compilation increased median build time to 90 seconds compared with 60 seconds for a full rebuild. The difference was statistically significant.',
  inconclusive: 'In this synthetic randomized engineering trial, 120 builds used the same codebase and hardware. Median build time was 60 seconds with incremental compilation and 60 seconds with a full rebuild. The difference was not statistically significant, and the confidence interval included both a speedup and a slowdown.',
};
if (!online && !fixtures[outcome]) throw Error('VERITY_TEST_OUTCOME must be supports, contradicts, or inconclusive.');
const claim = online ? 'Does pair programming improve code quality compared with solo programming?' : 'Does incremental compilation reduce build time compared with a full rebuild?';
const plan = await api('plan', 'POST', { claim });
const { id } = await api('research', 'POST', {
  ...plan,
  claim,
  query: online ? 'pair programming vs solo programming code quality' : 'incremental compilation build time',
  questions: [claim],
  searchOnline: online,
  attachments: online ? [] : ['Synthetic controlled observation.pdf'],
  uploads: online ? [] : [{
    source: {
      id: 'pdf-0123456789abcdef01234567', title: 'Synthetic QA fixture: ' + outcome,
      provider: 'Local upload', authors: [], type: 'PDF', access: 'full', venue: 'Test fixture',
    },
    passages: [{ location: 'Synthetic QA passage 1', text: fixtures[outcome] }],
  }],
});
const deadline = Date.now() + 6 * 60000;
while (Date.now() < deadline) {
  const report = await api('research/' + id);
  if (report.status === 'complete') {
    const citation = report.evidence?.find((item) => item.stance === outcome && item.passage?.text && report.sources?.some((source) => source.id === item.sourceId));
    if (!online && !citation) throw Error('Expected a source-linked ' + outcome + ' finding, got ' + JSON.stringify({ id, stances: report.evidence?.map((item) => item.stance), warnings: report.warnings }));
    if (online && !report.evidence?.length) throw Error('Online research completed without cited findings: ' + JSON.stringify({ id, warnings: report.warnings }));
    console.log(JSON.stringify({ status: report.status, outcome: online ? 'online' : outcome, reportUrl: new URL('/#report/' + id, base).href, model: report.analysis?.model, sources: report.sources?.length, indexed: report.analysis?.indexed, verified: report.analysis?.verified, citations: report.evidence?.length, matchedQuote: citation?.passage?.text, warnings: report.warnings }));
    process.exit(0);
  }
  if (report.status === 'failed' || report.status === 'stopped') throw Error('Investigation ' + report.status + ': ' + report.error);
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
throw Error('Hosted investigation did not finish within six minutes.');
