// One pass per graph revision. A preview only visits edges incident to the moving node.
export function indexFlow(flow) {
  const byId = new Map(flow.nodes.map(n => [n.id,n]));
  const incident = new Map(flow.nodes.map(n => [n.id,[]]));
  const edges = [], available = new Set();
  let width = 620, height = 200, done = 0;
  for (const target of flow.nodes) {
    width = Math.max(width,target.x+192);
    height = Math.max(height,target.y+110);
    if (target.state === 'done') done++;
    if (flow.run && target.state === 'waiting' && target.after.every(id => byId.get(id).state === 'done')) available.add(target.id);
    for (const id of target.after) {
      const edge = { key: id+':'+target.id, source: byId.get(id), target };
      edges.push(edge);
      incident.get(id).push(edge);
      incident.get(target.id).push(edge);
    }
  }
  return { byId, edges, incident, available, width, height, done };
}

export function edgePath({source, target}, point) {
  const a = source.id === point?.id ? point : source;
  const b = target.id === point?.id ? point : target;
  const x = a.x + 162, y = a.y + 37;
  return `M${x} ${y} C${x+38} ${y} ${b.x-38} ${b.y+37} ${b.x} ${b.y+37}`;
}

// Per workspace, never serialized into a shared canvas object.
export function createFlowViews() {
  const views = new Map();
  return key => {
    if (views.has(key)) return views.get(key);
    if (views.size >= 256) views.delete(views.keys().next().value);
    const view = { selected: '', scroll: new Map() };
    views.set(key,view);
    return view;
  };
}
