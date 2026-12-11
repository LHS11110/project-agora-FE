// Decoded fill images (patterns such as a slide's dot grid) for canvas painting.
// Only inline data is used: remote files would taint the raster canvas.
const images = new Map(), listeners = new Set();
let version = 0;
export const subscribeStyleImages = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const styleImagesVersion = () => version;
/** The decoded image, or null while it loads or if it cannot be used. */
export function styleImage(url) {
  let entry = images.get(url);
  if (!entry) {
    if (typeof Image === 'undefined' || !/^data:image\//i.test(url || '')) return null;
    entry = { image: new Image(), ready: false };
    images.set(url, entry);
    if (images.size > 64) images.delete(images.keys().next().value);
    entry.image.src = url;
    entry.image.decode().then(() => { entry.ready = entry.image.naturalWidth > 0; version++; for (const listener of listeners) listener(); }, () => {});
  }
  return entry.ready ? entry.image : null;
}
