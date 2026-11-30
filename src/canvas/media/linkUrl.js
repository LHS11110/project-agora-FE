import { inspectShareUrl } from '../../components/shareMedia.js';
import { initialVideoFields } from './mediaModel.js';

const URL_MEDIA_TYPES = new Set(['link', 'youtube', 'video']);

/** Shared-URL link objects (not uploaded files) can be pointed at a new address. */
export function canEditLinkUrl(item) {
  return item?.kind === 'link' && !item.filename && URL_MEDIA_TYPES.has(item.mediaType || 'link');
}

/**
 * Returns the link object re-targeted at `value`, or null when the address is not a valid https URL.
 * The media type follows the new address (web link, YouTube, or video file); playback restarts
 * for videos, and a title that was only the old address' default follows the new default.
 */
export function retargetLink(item, value, now = Date.now()) {
  const media = inspectShareUrl(value);
  if (!media || !item) return null;
  if (media.url === item.url) return item;
  const { defaultTitle, ...fields } = media;
  const next = { ...item, ...fields };
  delete next.mediaState;
  delete next.mediaLoop;
  Object.assign(next, initialVideoFields(media, now));
  const previousDefault = inspectShareUrl(item.url)?.defaultTitle;
  if (item.title && item.title === previousDefault) next.title = defaultTitle;
  return next;
}
