// QA: the four GEM instruction documents (docs/gems/<domain>.md). Each must hold exactly one
// copy-ready instruction block and one example output; the example must pass the real
// ymd_summary_v2 validator with no errors and no warnings, and feed the Brain and the journal.
// Run: node scripts/ymd-gem-docs-qa.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { extractRuleCandidates } from '../src/lib/brain/ruleModel.js';
import { buildObservation } from '../src/lib/journal/journalModel.js';
import { BOTTOM_LINE_MAX_CHARS, looksLikeSummaryV2, normalizeSummaryV2, SUMMARY_DOMAINS } from '../src/lib/summaryV2/schema.js';
import { DOMAIN_TEMPLATES } from '../src/lib/summaryV2/templates.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const check = (name, fn) => { fn(); pass += 1; console.log(`ok  ${name}`); };

const blocks = (markdown, language) => [...markdown.matchAll(new RegExp('^```' + language + '\\r?\\n([\\s\\S]*?)\\r?\\n```\\s*$', 'gm'))].map((match) => match[1]);
const ENVELOPE_KEYS = ['schema', 'domain', 'videoId', 'lang', 'scan', 'domainBlock', 'chapters', 'ruleCandidates', 'quotes', 'notCovered'];

for (const domain of SUMMARY_DOMAINS) {
  const file = path.resolve(here, `../docs/gems/${domain}.md`);
  const markdown = readFileSync(file, 'utf8');
  const skeletonKeys = Object.keys(DOMAIN_TEMPLATES[domain].skeleton);

  check(`${domain}.md: one copy-ready instruction block and one example, in Hebrew`, () => {
    assert.equal((markdown.match(/^```/gm) || []).length, 4, 'exactly two fenced blocks (4 fence lines)');
    const instructions = blocks(markdown, 'text');
    assert.equal(instructions.length, 1);
    assert.equal(blocks(markdown, 'json').length, 1);
    const text = instructions[0];
    assert.ok(!text.includes('```'), 'no nested fence inside the instruction block');
    assert.ok(/[א-ת]/.test(text), 'the instructions are written in Hebrew');
    assert.ok(text.includes('"ymd_summary_v2"'));
    assert.ok(text.includes(`"${domain}"`), 'the block fixes the domain value');
    for (const key of [...ENVELOPE_KEYS, ...skeletonKeys]) assert.ok(text.includes(`"${key}"`), `the instruction block does not explain "${key}"`);
    for (const verdict of ['act', 'watch', 'learn', 'skip']) assert.ok(text.includes(verdict));
    assert.ok(/לא צוין בתמלול/.test(text) && /השמט/.test(text), 'the block forbids filler text');
    assert.ok(text.includes(String(BOTTOM_LINE_MAX_CHARS)), 'the bottom-line limit is stated');
  });

  check(`${domain}.md: the example passes the ymd_summary_v2 validator with no errors and no warnings`, () => {
    const [exampleText] = blocks(markdown, 'json');
    assert.equal(looksLikeSummaryV2(exampleText), true, 'the GEM paste window recognises it as ymd_summary_v2');
    const raw = JSON.parse(exampleText);
    const result = normalizeSummaryV2(exampleText, { videoId: 'realVideo01' });
    assert.deepEqual([result.ok, result.errors, result.warnings], [true, [], []]);
    const summary = result.value;
    assert.equal(summary.domain, domain);
    assert.equal(summary.videoId, 'realVideo01', 'the example id is replaced by the real video id on save');
    assert.ok(summary.scan.bottomLine.length <= BOTTOM_LINE_MAX_CHARS, `bottomLine has ${summary.scan.bottomLine.length} characters`);
    assert.ok(summary.scan.top3.length >= 1 && summary.scan.top3.length <= 3);
    assert.ok(summary.chapters.length >= 2);
    for (const key of Object.keys(raw.domainBlock)) assert.ok(skeletonKeys.includes(key), `domainBlock.${key} is not part of the ${domain} template`);
    assert.deepEqual(Object.keys(summary.domainBlock).sort(), Object.keys(raw.domainBlock).sort(), 'nothing in the example domainBlock was dropped as a placeholder');
    assert.equal(JSON.stringify(summary).includes('לא צוין'), false);
  });

  check(`${domain}.md: the example feeds the Brain inbox${domain === 'markets_technical' ? ' and the daily journal' : ''}`, () => {
    const summary = normalizeSummaryV2(blocks(markdown, 'json')[0], { videoId: 'realVideo01' }).value;
    const video = { id: 'ext_realVideo01', youtubeId: 'realVideo01', title: 'סרטון דוגמה', channelTitle: 'מנטור', summaryV2: summary };
    const candidates = extractRuleCandidates(video);
    assert.ok(candidates.length >= 2, `only ${candidates.length} rule candidates`);
    for (const candidate of candidates) {
      assert.match(candidate.id, /^cand:[0-9a-f]{64}$/);
      assert.equal(candidate.domain, domain);
      assert.ok(candidate.if && candidate.then);
    }
    if (domain !== 'markets_technical') return;
    const context = { videoId: 'realVideo01', validUntilUtc: summary.domainBlock.validUntilUtc, tickers: summary.domainBlock.tickers };
    for (const row of summary.domainBlock.setups) {
      const observation = buildObservation('setup', row, context);
      assert.ok(observation && observation.invalidation, 'every setup can be added to the journal and has an invalidation');
    }
    for (const row of summary.domainBlock.levels) assert.ok(buildObservation('level', row, context), 'every level has a numeric price');
    assert.ok(['Risk-On', 'Risk-Off', 'Mixed'].includes(summary.domainBlock.regime.value));
  });
}

console.log(`\nymd-gem-docs-qa: ${pass} checks passed`);
