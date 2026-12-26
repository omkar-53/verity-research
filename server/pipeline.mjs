import { createHash } from 'node:crypto';
import he from 'he';
import { aiClient } from './ai.mjs';
import { arxivIdFromLink, discover } from './search.mjs';

export function sanitizeResearchText(value) {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0);
    return code === 0 || code >= 0xd800 && code <= 0xdfff ? '\uFFFD' : character;
  }).join('');
}

export function embeddingFallbackMessage(error) {
  const status = error.message.match(/HTTP (\d{3})/)?.[1];
  if (status === '429')
    return 'Gemini embeddings reached an API quota or rate limit (HTTP 429). This report used text search and Gemini relevance ranking instead. Check the Gemini API project limits.';
  if (status === '503')
    return 'Gemini embeddings are temporarily unavailable (HTTP 503). This report used text search and Gemini relevance ranking instead.';
  if (status === '401' || status === '403')
    return 'Gemini embeddings could not access the configured API project (HTTP ' + status + '). This report used text search and Gemini relevance ranking instead.';
  return 'Gemini embeddings were unavailable. This report used text search and Gemini relevance ranking instead.';
}

export function ensureSummaryCoverage(summary, evidence) {
  const covered = new Set(summary.map((item) => evidence.find((finding) => finding.id === item.evidenceId)?.stance).filter(Boolean));
  for (const stance of ['supports', 'contradicts', 'inconclusive']) {
    if (covered.has(stance)) continue;
    const finding = evidence.find((item) => item.stance === stance);
    if (!finding) continue;
    const item = { text: finding.finding, evidenceId: finding.id };
    if (summary.length < 5) summary.push(item);
    else {
      const duplicate = summary.findIndex((summaryItem) => {
        const cited = evidence.find((candidate) => candidate.id === summaryItem.evidenceId);
        return cited && summary.filter((other) => evidence.find((candidate) => candidate.id === other.evidenceId)?.stance === cited.stance).length > 1;
      });
      if (duplicate >= 0) summary.splice(duplicate, 1, item);
    }
    covered.add(stance);
  }
  return summary;
}

function sanitizeResearchData(value) {
  if (typeof value === 'string') return sanitizeResearchText(value);
  if (Array.isArray(value)) return value.map(sanitizeResearchData);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [sanitizeResearchText(key), sanitizeResearchData(item)]));
  return value;
}

async function boundedFetch(url, options = {}, maxBytes = 4_000_000) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12_000), redirect: 'follow' });
  if (!response.ok || !response.body) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(Buffer.from(chunk));
  }
  return { response, bytes: Buffer.concat(chunks) };
}

async function europePmcId(source) {
  if (/^PMC\d+$/.test(source.pmcid || '')) return source.pmcid;
  if (!source.doi) return null;
  const url = new URL('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
  url.search = new URLSearchParams({ query: 'DOI:"' + source.doi + '" AND OPEN_ACCESS:Y', format: 'json', pageSize: '1', resultType: 'core' });
  const result = await boundedFetch(url);
  if (!result) return null;
  const data = JSON.parse(result.bytes.toString());
  return data.resultList?.result?.[0]?.pmcid || null;
}

async function europePmcFullText(pmc) {
  if (!pmc) return [];
  const url = 'https://www.ebi.ac.uk/europepmc/webservices/rest/' + encodeURIComponent(pmc) + '/fullTextXML';
  const result = await boundedFetch(url);
  if (!result) return [];
  const xml = result.bytes.toString().split(/<(?:ref-list|bibliography)\b/i)[0];
  return [...xml.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)]
    .slice(0, 140).map((match, index) => ({
      location: 'Europe PMC · paragraph ' + (index + 1),
      text: he.decode(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(),
    })).filter((passage) => passage.text.length >= 70);
}

async function unpaywallPdf(source, env) {
  if (!source.doi || !env.UNPAYWALL_EMAIL?.trim()) return null;
  const url = new URL('https://api.unpaywall.org/v2/' + encodeURIComponent(source.doi));
  url.searchParams.set('email', env.UNPAYWALL_EMAIL.trim());
  const result = await boundedFetch(url, {}, 1_000_000);
  if (!result) return null;
  const data = JSON.parse(result.bytes.toString());
  const locations = [data.best_oa_location, ...(data.oa_locations || [])].filter(Boolean);
  return locations.map((location) => location.url_for_pdf).find((value) => /^https?:\/\//i.test(value)) || null;
}

async function pdfPassages(url) {
  const result = await boundedFetch(url, { headers: { Accept: 'application/pdf' } }, 20_000_000);
  if (!result || !(result.response.headers.get('content-type') || '').toLowerCase().includes('pdf') && !/\.pdf(?:$|[?#])/i.test(url)) return [];
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(result.bytes), useSystemFonts: true }).promise;
  const passages = [];
  for (let pageNo = 1; pageNo <= Math.min(doc.numPages, 100); pageNo++) {
    const page = await doc.getPage(pageNo);
    const content = await page.getTextContent();
    const text = content.items.map((item) => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
    if (text.length >= 70) passages.push({ location: 'Open access PDF · page ' + pageNo, text });
  }
  return passages;
}

async function fullText(source, env) {
  const arxiv =
    (source.doi || '').match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5})$/i)?.[1] ||
    source.arxivId ||
    arxivIdFromLink(source.url);
  const pmc = /^PMC\d+$/.test(source.pmcid) && source.pmcid;
  if (pmc || source.doi) {
    try {
      const id = await europePmcId(source);
      const passages = await europePmcFullText(id);
      if (passages.length) return passages;
    } catch { /* Continue to other open access locations. */ }
  }
  if (arxiv) {
    try {
      const response = await boundedFetch('https://arxiv.org/html/' + arxiv);
      if (response) {
        const xml = response.bytes.toString().split(/<(?:ref-list|bibliography)\b/i)[0];
        const passages = [...xml.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)].slice(0, 100)
          .map((match, index) => ({ location: 'arXiv · paragraph ' + (index + 1), text: he.decode(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() }))
          .filter((passage) => passage.text.length >= 70);
        if (passages.length) return passages;
      }
    } catch { /* Try listed open access PDFs. */ }
  }
  const pdfUrl = source.oaPdfUrl || await unpaywallPdf(source, env);
  if (pdfUrl) {
    try { return await pdfPassages(pdfUrl); } catch { /* Keep the abstract when PDF parsing fails. */ }
  }
  return [];
}

export function chunksFor(passages) {
  const chunks = [];
  for (const passage of passages) {
    const sentences = new Intl.Segmenter('en', { granularity: 'sentence' }).segment(passage.text);
    let buffer = '';
    for (const { segment } of sentences) {
      if (buffer && buffer.length + segment.length > 900) {
        chunks.push({ location: passage.location, text: buffer.trim() });
        buffer = '';
      }
      if (segment.length > 1400) {
        for (let i = 0; i < segment.length; i += 850)
          chunks.push({ location: passage.location, text: segment.slice(i, i + 900).trim() });
      } else buffer += segment;
    }
    if (buffer.trim()) chunks.push({ location: passage.location, text: buffer.trim() });
  }
  return chunks.filter((p) => p.text.length >= 35);
}

// Keep the complete local context available to the verifier when a proposed quote
// omits an outcome named in the finding. The final quoted span stays verbatim.
export function citationText(passage, finding, quote, claim) {
  if (quote.length < 15 || !passage.includes(quote)) return null;
  const numbers = finding.match(/\b\d+(?:[.,]\d+)?%?/g) || [];
  if (numbers.some((number) => !passage.includes(number))) return null;
  const words = (value) => new Set(value.toLowerCase().match(/[a-z]{4,}/g) || []);
  const asserted = words(finding),
    quoted = words(quote);
  const missing = [...words(claim)].filter((word) => asserted.has(word) && !quoted.has(word));
  if (missing.length || numbers.some((number) => !quote.includes(number))) return passage;
  return quote;
}

export async function verifiedFindings(ai, plan, ranked) {
  const evidence = [];
  const acceptedPerSource = new Map();
  let proposed = 0;
  async function reviewBatch(batch) {
    const result = await ai.analyze({
      claim: plan.claim,
      questions: plan.questions.map((text, index) => ({ index, text })),
        passages: batch.map((p, index) => ({ index, publication: p.title, access: p.access, location: p.location, text: p.content })),
    });
    proposed += result.findings.length;
    const candidates = result.findings.flatMap((f) => {
      if (!batch[f.chunk] || !plan.questions[f.question]) return [];
      const quote = citationText(batch[f.chunk].content, f.finding, f.quote.trim(), plan.claim);
      return quote ? [{ ...f, quote }] : [];
    });
    if (!candidates.length) return;
    const { accepted } = await ai.verify({
      claim: plan.claim,
      candidates: candidates.map((f, index) => ({
        index,
        quote: f.quote,
        finding: f.finding,
        stance: f.stance,
      })),
    });
    const safe = new Set(accepted);
    // A useful verbatim result can be rejected because the generated
    // paraphrase adds an unsupported detail. Give the reviewer the quote
    // itself as the complete finding, and retain only that exact wording.
    const rejected = candidates.map((_, index) => index).filter((index) => !safe.has(index));
    if (rejected.length) {
      const retry = await ai.verify({
        claim: plan.claim,
        candidates: rejected.map((index, next) => ({
          index: next,
          quote: candidates[index].quote,
          finding: candidates[index].quote,
          stance: candidates[index].stance,
        })),
      });
      for (const index of retry.accepted)
        if (rejected[index] !== undefined) safe.add(rejected[index]);
    }
    for (const k of safe) {
      const f = candidates[k];
      if (!f) continue;
      const p = batch[f.chunk];
      const sourceCount = acceptedPerSource.get(p.source_id) || 0;
      if (p.access === 'abstract' && sourceCount >= 1) continue;
      const direct = !accepted.includes(k);
      const finding = direct ? f.quote : f.finding;
      const id = createHash('sha256')
        .update(p.source_id + f.quote)
        .digest('hex')
        .slice(0, 24);
      if (evidence.some((e) => e.id === id)) continue;
      evidence.push({
        id,
        sourceId: p.source_id,
        title: finding,
        finding,
        stance: f.stance,
        passage: { text: f.quote, location: p.location },
        chunkId: p.id,
        question: plan.questions[f.question],
        explanation: direct ? 'The cited passage states this result directly.' : f.reason,
        limitations: direct ? ['Interpret this result within the source’s study design and population.'] : [f.limitation],
        reviewed: false,
        aiVerified: true,
      });
      acceptedPerSource.set(p.source_id, sourceCount + 1);
    }
  }
  for (let i = 0; i < ranked.length; i += 5)
    await reviewBatch(ranked.slice(i, i + 5));
  // A dense multi-passage prompt can miss a direct result. Give the most
  // relevant passages individual attention, while keeping the same quote
  // matching and independent citation review gates.
  if (!evidence.length)
    for (const passage of ranked.slice(0, 3))
      await reviewBatch([passage]);
  return { evidence, proposed };
}

function diversifyBySource(passages, limit, perSourceLimit = 2) {
  const groups = new Map();
  for (const passage of passages) {
    const group = groups.get(passage.source_id) || [];
    if (group.length < perSourceLimit) group.push(passage);
    groups.set(passage.source_id, group);
  }
  const result = [];
  while (result.length < limit) {
    let added = false;
    for (const group of groups.values()) {
      if (group.length && result.length < limit) {
        result.push(group.shift());
        added = true;
      }
    }
    if (!added) break;
  }
  return result;
}

export function selectPassagesForIndex(rows, plan, limit) {
  const terms = [...new Set((plan.claim + ' ' + plan.query + ' ' + plan.questions.join(' '))
    .toLowerCase().match(/[a-z0-9+#]{3,}/g) || [])]
    .filter((term) => !['does', 'what', 'with', 'from', 'than', 'this', 'that', 'were', 'have', 'compared', 'which', 'their'].includes(term));
  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.source.id) || [];
    group.push(row);
    groups.set(row.source.id, group);
  }
  for (const group of groups.values()) group.sort((a, b) => {
    const score = (row) => {
      const content = row.text.toLowerCase();
      const title = row.source.title.toLowerCase();
      return terms.reduce((n, term) => n + (content.includes(term) ? 1 : 0) + (title.includes(term) ? 0.6 : 0), 0);
    };
    return score(b) - score(a);
  });
  const selected = [];
  while (selected.length < limit) {
    let added = false;
    for (const group of groups.values()) {
      if (group.length && selected.length < limit) {
        selected.push(group.shift());
        added = true;
      }
    }
    if (!added) break;
  }
  return selected;
}

export async function rankChunks(db, jobId, archive, queryVectors, queries, indexedIds, limit = 40) {
  const scores = new Map();
  for (const [i, query] of queries.entries()) {
    const result = await db.query(
      `WITH ranked AS (SELECT id,row_number() OVER(ORDER BY embedding <=> $2::vector,id) AS semantic,
      row_number() OVER(ORDER BY ts_rank_cd(to_tsvector('english',content),to_tsquery('english', nullif(array_to_string(tsvector_to_array(to_tsvector('english',$3)), ' | '),''))) DESC,id) AS lexical
      FROM chunks WHERE job=$1 AND id=ANY($4::int[])) SELECT id,(1.0/(30+semantic)+1.0/(30+lexical)) AS score FROM ranked ORDER BY score DESC LIMIT 16`,
      [jobId, JSON.stringify(queryVectors[i]), query, indexedIds],
    );
    for (const row of result.rows) scores.set(row.id, (scores.get(row.id) || 0) + Number(row.score));
  }
  const sorted = [...scores]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => archive[id - 1]);
  return diversifyBySource(sorted, limit, 2);
}

export function rankTextChunks(archive, queries, limit = 40) {
  const terms = [...new Set(queries.join(' ').toLowerCase().match(/[a-z]{4,}/g) || [])]
    .filter((word) => !['does', 'what', 'with', 'from', 'than', 'this', 'that', 'were', 'have', 'compared'].includes(word));
  const sorted = [...archive]
    .map((passage) => {
      const content = passage.content.toLowerCase();
      const title = passage.title.toLowerCase();
      return { passage, score: terms.reduce((score, word) => score + (content.includes(word) ? 1 : 0) + (title.includes(word) ? 0.35 : 0), 0) };
    })
    .sort((a, b) => b.score - a.score || a.passage.id - b.passage.id)
    .map(({ passage }) => passage);
  return diversifyBySource(sorted, limit, 2);
}

export function fuseRankedCandidates(rankedLists, limit = 40) {
  const scores = new Map();
  for (const list of rankedLists) {
    list.forEach((passage, index) => {
      const id = passage.source_id + ':' + passage.id;
      scores.set(id, (scores.get(id) || 0) + 1 / (30 + index + 1));
    });
  }
  const firstById = new Map(rankedLists.flat().map((passage) => [passage.source_id + ':' + passage.id, passage]));
  return diversifyBySource([...scores]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => firstById.get(id)), limit, 2);
}

export async function rerankChunks(ai, plan, candidates, warnings) {
  if (candidates.length <= 1) return { passages: candidates, method: 'hybrid' };
  const byId = new Map(candidates.map((passage) => [passage.id, passage]));
  try {
    const { ordered } = await ai.rerank({
      claim: plan.claim,
      questions: plan.questions,
      candidates: candidates.map(({ id, title, location, content, access }) => ({ id, title, location, access, text: content.slice(0, 850) })),
    });
    const ids = [...new Set(ordered.filter((id) => byId.has(id)))];
    if (ids.length) {
      const passages = [...ids.map((id) => byId.get(id)), ...candidates.filter(({ id }) => !ids.includes(id))];
      return { passages: passages.slice(0, 40), method: 'model' };
    }
  } catch {
    // Hybrid ranking is still available after a reranking request fails.
  }
  warnings.push('Model reranking was unavailable. Passages use hybrid search order.');
  return { passages: candidates.slice(0, 40), method: 'hybrid-fallback' };
}

async function collectDocuments(plan, uploads, env) {
  const warnings = uploads.flatMap((u) => (u.warning ? [u.warning] : []));
  let sources = [];
  let discovery = { providerCounts: {}, recordsReturned: 0, uniqueSources: 0 };
  if (plan.searchOnline) {
    try {
      const result = await discover(plan.query, env, undefined, plan.questions);
      sources = result.sources;
      discovery = result.discovery || discovery;
      warnings.push(...result.warnings);
    } catch (e) {
      if (!uploads.length) throw e;
      warnings.push(e.message);
    }
  }

  const material = new Map();
  for (const upload of uploads) {
    if (material.has(upload.source.id)) continue;
    sources.push(upload.source);
    material.set(upload.source.id, upload.passages);
  }
  const pendingSources = sources.filter((s) => !material.has(s.id));
  for (let i = 0; i < pendingSources.length; i += 4) await Promise.all(
    pendingSources.slice(i, i + 4).map(async (s) => {
        let paragraphs = [];
        try {
          paragraphs = await fullText(s, env);
        } catch {
          /* The indexed abstract can still be used. */
        }
        if (paragraphs.length) s.access = 'full';
        material.set(s.id, [
          ...(s.abstract ? [{ text: s.abstract, location: 'Indexed abstract' }] : []),
          ...paragraphs,
        ]);
      }),
  );
  return { sources, warnings, passages: [...material], discovery };
}

export async function pipeline({ db, jobId, plan, uploads, env, stage, ai = aiClient(env) }) {
  const started = Date.now();
  await stage('searching', 'Discovering scholarly sources');
  const {
    rows: [checkpoint],
  } = await db.query('SELECT documents FROM research_inputs WHERE run=$1', [jobId]);
  const documents = sanitizeResearchData(checkpoint?.documents || (await collectDocuments(plan, uploads, env)));
  if (!checkpoint)
    await db.query('INSERT INTO research_inputs VALUES($1,$2) ON CONFLICT DO NOTHING', [
      jobId,
      documents,
    ]);
  const { sources, warnings, discovery = {} } = documents;
  const material = new Map(documents.passages);
  const textCoverage = { fullTextSources: 0, abstractSources: 0, metadataOnlySources: 0, fullTextPassages: 0, abstractPassages: 0 };
  for (const source of sources) {
    const passages = material.get(source.id) || [];
    if (passages.some((passage) => passage.location !== 'Indexed abstract')) {
      textCoverage.fullTextSources++;
      textCoverage.fullTextPassages += passages.filter((passage) => passage.location !== 'Indexed abstract').length;
    }
    if (source.abstract) {
      textCoverage.abstractSources++;
      textCoverage.abstractPassages += passages.filter((passage) => passage.location === 'Indexed abstract').length;
    }
    if (!passages.length) textCoverage.metadataOnlySources++;
  }
  await stage('reading', 'Extracting and indexing source passages');
  const rows = sources.flatMap((s) =>
    chunksFor(material.get(s.id) || []).map((p) => ({ ...p, source: s })),
  );
  // Select claim-relevant passages across publications before spending embedding quota.
  const configuredLimit = Number.parseInt(env.GEMINI_PASSAGE_LIMIT || '', 10);
  const passageLimit = ai.provider === 'Gemini'
    ? Math.max(80, Math.min(320, Number.isFinite(configuredLimit) ? configuredLimit : 160))
    : 160;
  const selected = selectPassagesForIndex(rows, plan, passageLimit);
  if (rows.length > selected.length)
    warnings.push('Semantic embedding used ' + selected.length + ' of ' + rows.length + ' chunks. All collected chunks remained in lexical search.');
  const metadata = sources.filter((s) => s.access === 'metadata').length;
  if (metadata) warnings.push(metadata + ' publications provided metadata only.');
  const archive = rows.map((p, i) => ({
    id: i + 1,
    source_id: p.source.id,
    title: p.source.title,
    location: p.location,
    content: p.text,
    access: p.source.access,
  }));
  const rowIds = new Map(rows.map((passage, index) => [passage, index + 1]));
  const selectedIds = selected.map((passage) => rowIds.get(passage));
  const selectedArchive = selectedIds.map((id) => archive[id - 1]);
  let candidates = [];
  let embeddingStatus = archive.length ? 'active' : 'not-needed';
  let embeddingWarning;
  if (archive.length) {
    let vectors;
    try {
      vectors = await ai.embed([...selectedArchive.map((p) => p.content), plan.claim, ...plan.questions]);
    } catch (error) {
      embeddingStatus = 'text-fallback';
      embeddingWarning = error.message;
      warnings.push(embeddingFallbackMessage(error));
    }
    for (const [index, row] of selectedArchive.entries())
      await db.query(
        'INSERT INTO chunks(job,id,source_id,title,location,content,embedding) VALUES($1,$2,$3,$4,$5,$6,$7::vector) ON CONFLICT(job,id) DO UPDATE SET source_id=excluded.source_id,title=excluded.title,location=excluded.location,content=excluded.content,embedding=excluded.embedding',
        [
          jobId,
          row.id,
          row.source_id,
          row.title,
          row.location,
          row.content,
          vectors ? JSON.stringify(vectors[index]) : null,
        ],
      );
    const lexicalCandidates = rankTextChunks(archive, [plan.claim, ...plan.questions], 40);
    let semanticCandidates = [];
    if (vectors) {
      semanticCandidates = await rankChunks(db, jobId, archive, vectors.slice(selectedArchive.length), [
        plan.claim, ...plan.questions,
      ], selectedIds, 40);
    }
    candidates = fuseRankedCandidates([semanticCandidates, lexicalCandidates], 40);
  }
  if (candidates.length > 1) await stage('reading', 'Reranking retrieved passages');
  const { passages: ranked, method: ranking } = await rerankChunks(ai, plan, candidates, warnings);
  await stage('reading', 'Classifying findings and checking citations');
  const { evidence, proposed } = await verifiedFindings(ai, plan, ranked);
  if (!evidence.length)
    warnings.push('No finding passed passage matching and citation review. The report abstains.');
  const summary = [];
  if (!evidence.length)
    summary.push({ text: `${archive.length} passages were searched and ${ranked.length} were reviewed, but no proposed finding passed citation review. The available material does not establish the claim.` });
  if (evidence.length) {
    await stage('reading', 'Writing and verifying the cited report');
    const draft = await ai.synthesize({
      claim: plan.claim,
      findings: evidence.map((e, index) => ({
        index,
        finding: e.finding,
        stance: e.stance,
        limitation: e.limitations,
      })),
    });
    const anchored = draft.statements.filter((s) => {
      const quote = evidence[s.index]?.passage.text;
      return quote && citationText(quote, s.text, quote, plan.claim);
    });
    if (anchored.length) {
      const checked = await ai.verify({
        claim: plan.claim,
        candidates: anchored.map((s, index) => ({
          index,
          finding: s.text,
          quote: evidence[s.index].passage.text,
          stance: evidence[s.index].stance,
        })),
      });
      for (const i of new Set(checked.accepted))
        if (anchored[i])
          summary.push({ text: anchored[i].text.replace(/\s*\[\d+\]/g, ''), evidenceId: evidence[anchored[i].index].id });
    }
    if (!summary.length)
      warnings.push('The synopsis did not pass citation review. Verified findings are shown directly.');
    ensureSummaryCoverage(summary, evidence);
  }
  return sanitizeResearchData({
    sources,
    evidence,
    summary,
    warnings,
    analysis: {
      model: ai.model,
      provider: ai.provider,
      embeddingModel: ai.embeddingModel,
      embeddingProvider: ai.embeddingProvider ?? ai.provider,
      embeddingStatus,
      embeddingWarning,
      indexed: selectedArchive.length,
      lexicallySearchable: archive.length,
      embedded: embeddingStatus === 'active' ? selectedArchive.length : 0,
      discoveredSources: sources.length,
      recordsReturned: discovery.recordsReturned ?? sources.length,
      uniqueSourcesAfterDeduplication: discovery.uniqueSources ?? sources.length,
      providerCounts: discovery.providerCounts ?? {},
      searchQueries: discovery.searchQueries ?? [plan.query],
      abstractsEnriched: discovery.abstractsEnriched ?? 0,
      ...textCoverage,
      passagesBeforeCap: rows.length,
      passagesAfterCap: selected.length,
      candidates: candidates.length,
      ranking,
      retrieved: ranked.map((p) => p.id),
      proposed,
      verified: evidence.length,
      elapsedMs: Date.now() - started,
      ...ai.metrics,
      version: 'hybrid-rag-3',
      query: plan.query,
    },
  });
}
