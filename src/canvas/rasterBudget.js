/**
 * Pixels one object may use so that a whole scene's rasters fit in `budget`.
 *
 * Objects that need less than the limit get all they need, and what they leave
 * over goes to larger ones. Dividing the budget evenly instead starved a slide's
 * background and pictures because of the hundreds of small labels around them.
 *
 * @param {Array<[string, object]>} entries scene items
 */
export function rasterPixelLimit(entries, world, ratio, budget, { min = 64, max = 2_000_000 } = {}) {
  // needs[k] counts objects needing up to 2^k pixels.
  const top = Math.ceil(Math.log2(max)), needs = new Array(top + 1).fill(0);
  for (const [, item] of entries) {
    const width = Number(item?.width) * world.width, height = Number(item?.height) * world.height;
    const pixels = width > 0 && height > 0 ? width * height * ratio * ratio : 4096;
    needs[Math.max(0, Math.min(top, Math.ceil(Math.log2(Math.max(1, pixels)))))]++;
  }
  // The largest limit whose total, sum(min(need, limit)), stays within the budget.
  let spent = 0, above = entries.length, limit = min;
  for (let k = 0; k <= top; k++) {
    const size = 2 ** k;
    if (spent + above * size > budget) {
      // Quarter octaves: fine enough to use the budget, coarse enough to be stable.
      if (above) limit = Math.max(limit, 2 ** (Math.floor(Math.log2((budget - spent) / above) * 4) / 4));
      break;
    }
    limit = size;
    spent += needs[k] * size; above -= needs[k];
  }
  return Math.max(min, Math.min(max, limit >= 2 ** top ? max : limit));
}
