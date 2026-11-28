// Pull every YouTube video id out of free text: a pasted Gmail body, a newsletter, or a plain list
// of links. Handles watch / youtu.be / shorts / live / embed URLs, Google redirect wrappers
// (google.com/url?q=…), percent-encoded links and HTML-escaped "&amp;".
// Output is de-duplicated by video id — the idempotency key of the ingest queue.

const VIDEO_ID_IN_URL = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^\s#"'<>]*?&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/gi;

// Only the characters that hide a wrapped YouTube URL are decoded, so malformed "%" sequences in
// ordinary email text can never throw.
const ENCODED_URL_CHARS = [
  [/%3A/gi, ':'], [/%2F/gi, '/'], [/%3F/gi, '?'], [/%3D/gi, '='], [/%26/gi, '&'], [/%25/gi, '%'],
];

function unwrap(text) {
  let out = String(text || '').replace(/&amp;/gi, '&');
  // Two rounds cover a link that was encoded twice (redirect inside a redirect).
  for (let round = 0; round < 2; round += 1) {
    for (const [pattern, char] of ENCODED_URL_CHARS) out = out.replace(pattern, char);
  }
  return out;
}

/**
 * @param {string} text
 * @returns {{ videoIds: string[], totalMatches: number, duplicates: number }}
 */
export function extractYouTubeVideoIds(text) {
  const seen = new Set();
  const videoIds = [];
  let totalMatches = 0;
  for (const match of unwrap(text).matchAll(VIDEO_ID_IN_URL)) {
    totalMatches += 1;
    const videoId = match[1];
    if (seen.has(videoId)) continue;
    seen.add(videoId);
    videoIds.push(videoId);
  }
  return { videoIds, totalMatches, duplicates: totalMatches - videoIds.length };
}
