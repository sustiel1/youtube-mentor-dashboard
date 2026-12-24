// Pure helpers that read a stored video record for the mentor-strategy bridge.
// Shared by the "אסטרטגיה ל-XMI" panel and the Gem picker modal, so both resolve the very same
// YouTube id and mentor name. No storage, no network, no React.
import { parseYouTubeVideoId } from '../youtubeUrlParser.js';

// Stored records differ: some carry `youtubeId` / `videoId`, others only a watch link, a thumbnail URL or
// the 11-char id as their own `id` (channel-scan records have no explicit id field at all).
// After the explicit fields, parse the links with the app's own YouTube parser.
export function videoIdOf(video) {
  if (!video) return '';
  const explicit = video.summaryV2?.videoId || video.youtubeId || video.videoId;
  if (explicit) return explicit;
  for (const link of [video.url, video.youtubeUrl, video.videoUrl, video.link, video.id]) {
    const parsed = parseYouTubeVideoId(link);
    if (parsed) return parsed;
  }
  return /\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//.exec(String(video.thumbnail || ''))?.[1] || '';
}

// Mentor name resolved exactly like the dashboard cards (Dashboard.jsx getMentorName):
// the mentor record behind `mentorId` first (`mentorsById` is a Map id → record), then the name
// fields stored on the video itself.
export function mentorOf(video, mentorsById = new Map()) {
  if (!video) return '';
  const record = mentorsById.get(video.mentorId);
  const handle = video.handle || video.channelHandle;
  return String(
    record?.name || video.mentorName || video.channelName || video.channelTitle || video.youtubeChannelTitle
      || video.author || video.sourceTitle || (handle ? `@${String(handle).replace(/^@/, '')}` : ''),
  ).trim();
}
