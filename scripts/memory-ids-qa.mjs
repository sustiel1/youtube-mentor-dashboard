// QA: the browser ports in src/lib/memory/ids.js must reproduce the hub's shared vectors exactly
// (plan §3.4, §3.7). Fixtures are byte-identical copies of ticker-memory-hub/fixtures/*.v1.json.
// Run: node scripts/memory-ids-qa.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  canonicalJson, memberHashPayload, memberHash, deriveYtItemId, fnv1a64hex, normalizeHe, normalizeTicker,
} from '../src/lib/memory/ids.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (name) => JSON.parse(readFileSync(path.join(here, 'fixtures', 'memory', name), 'utf8'));

let pass = 0;
let skipped = 0;
const check = async (name, fn) => {
  await fn();
  pass += 1;
  console.log(`ok  ${name}`);
};

// ---- id vectors: every YouTube vector must match; X vectors are skipped (not used by YMD) ----
const idVectors = load('id-vectors.v1.json');
assert.equal(idVectors.idScheme, 1, 'idScheme must be 1');
for (const v of idVectors.vectors) {
  if (v.input.sourceKind !== 'youtube') { skipped += 1; continue; }
  await check(`id: ${v.name}`, () => assert.deepEqual(deriveYtItemId(v.input), v.expected));
}

// ---- content-hash vectors: canonical JSON and sha256 must match exactly ----
const hashVectors = load('content-hash-vectors.v1.json');
for (const v of hashVectors.vectors) {
  await check(`hash canonical: ${v.name}`, () => assert.equal(canonicalJson(memberHashPayload(v.input)), v.canonical));
  await check(`hash sha256: ${v.name}`, async () => assert.equal(await memberHash(v.input), v.expected));
}

// ---- extra guards on the primitives ----
await check('fnv1a64hex empty string = offset basis', () => assert.equal(fnv1a64hex(''), 'cbf29ce484222325'));
await check('fnv1a64hex is 16 lowercase hex', () => assert.match(fnv1a64hex('NVDA מזנקת'), /^[0-9a-f]{16}$/));
await check('normalizeHe maqaf splits token', () => assert.equal(normalizeHe('ב־NVDA'), 'ב nvda'));
await check('normalizeHe prefix variant', () => assert.equal(normalizeHe('מזנקת'), 'מזנקת זנקת'));
await check('normalizeHe final letters folded', () => assert.equal(normalizeHe('החשבון'), 'החשבונ חשבונ'));
await check('normalizeTicker stop-list', () => assert.equal(normalizeTicker('CPI').ok, false));
await check('normalizeTicker class share', () => assert.deepEqual(normalizeTicker('brk/b'), { ok: true, ticker: 'BRK.B' }));

console.log(`\nmemory-ids-qa: ${pass} passed, ${skipped} X vectors skipped`);
