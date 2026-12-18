// A frame can act on what lies inside it: its range is what is drawn, so an object
// belongs to it while the object's centre is within the frame.
const NOT_STATEFUL = new Set(['portfolio', 'channel']);

/** Spatial index entries whose centre is inside `frame`. `query`: bounds → entries. */
export function entriesInFrame(frameId, frame, query) {
  const area = { minX: frame.x, minY: frame.y, maxX: frame.x + frame.width, maxY: frame.y + frame.height };
  return query(area).filter(({ id, item, bounds }) => {
    if (!item || !bounds || String(id) === String(frameId) || NOT_STATEFUL.has(item.kind)) return false;
    const x = (bounds.minX + bounds.maxX) / 2, y = (bounds.minY + bounds.maxY) / 2;
    return x >= area.minX && x <= area.maxX && y >= area.minY && y <= area.maxY;
  });
}
