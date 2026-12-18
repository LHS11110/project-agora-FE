import { isLogicGate, nearestLogicPort } from '../logicGates.js';
import { encodeWaypoints } from './waypoints.js';

export const CONNECT_PROMPT = '도착 오브젝트를 선택해 연결을 완성하세요. 빈 곳을 클릭하면 그 지점을 차례로 거쳐 갑니다.';

const centerOf = (item, world) => ({
  x: ((Number(item?.x) || 0) + (Number(item?.width) || .14) / 2) * world.width,
  y: ((Number(item?.y) || 0) + (Number(item?.height) || .12) / 2) * world.height,
});

/** The connector that joining `fromId` to `toId` creates. The line shown while
 * connecting is drawn from it too, so it has the shape the connector will have. */
export function connectorDraft(fromId, toId, items, world, { visualStyle = 'standard', color, strokeWidth, headSize, startHead, endHead, waypoints = [] } = {}) {
  const from = items[fromId], to = items[toId];
  const logicWire = isLogicGate(from?.shapeType) || isLogicGate(to?.shapeType);
  const fromPort = nearestLogicPort(from, 'output', centerOf(to, world), world)?.id;
  const toPort = nearestLogicPort(to, 'input', centerOf(from, world), world)?.id;
  return {
    ...(fromPort ? { fromPort } : {}), ...(toPort ? { toPort } : {}),
    kind: 'connector', visualStyle, bend: 0, from: fromId, to: toId, color, strokeWidth, headSize,
    startHead: logicWire ? 'none' : startHead, endHead: logicWire ? 'none' : endHead,
    // Clicked points (normalized), in order: the line passes through each of them.
    ...(waypoints?.length && from && to ? { waypoints: encodeWaypoints(from, to, waypoints) } : {}),
  };
}
