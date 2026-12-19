import { isFlow } from './flow/model.js';
import { ui } from '../i18n/locale.js';
import { hasFrameControls, frameRoles } from './portfolio/frameModel.js';
import {hasRenderedAnimation} from './portfolio/portfolioModel.js';
import {isRasterCode,codePreviewHeight} from './codePreviewMetrics.js';
import { shapeStrokeWidth } from './shapeAppearance.js';
import { shapeOutlinePaths } from './shapeGeometry.js';
import { shapeArrowGeometry } from '../components/shapeArrowGeometry.js';
import { itemDepth } from './itemDepth.js';
import { connectorGeometry } from '../components/connectorGeometry.js';
import { strokeSelectionGeometry } from './strokeSelection.js';
import { isRasterContent as isRasterText } from './plainTextRaster.js';
import { isOverviewProxy, isRasterImage } from './sceneRepresentation.js';
import { isAgentRulesObject } from './agentRules/agentRulesModel.js';
import { isCodeVizObject } from './codeViz/codeVizModel.js';

export { isRasterImage };
export const isVectorItem = item => !item?.runtimeRole && !isFlow(item) && !isAgentRulesObject(item) && !isCodeVizObject(item) && (['shape', 'stroke', 'connector'].includes(item?.kind) || isRasterText(item));
export const needsVectorDom = (id, item, selected, editingId, connectionStartId, world = {width:1600,height:1000}, scale = 1, quality = 'high') =>
  hasRenderedAnimation(item) || (!isVectorItem(item) && !isRasterImage(item) && !isOverviewProxy(item,world,scale,quality)) || selected.has(String(id)) || editingId === id || connectionStartId === id
  || (item.kind === 'connector' && Boolean(item.label));

function distance(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(point.x-a.x-t*dx, point.y-a.y-t*dy);
}
function unrotate(point, cx, cy, degrees) {
  const angle = -(Number(degrees) || 0)*Math.PI/180, dx=point.x-cx, dy=point.y-cy;
  return {x:cx+dx*Math.cos(angle)-dy*Math.sin(angle), y:cy+dx*Math.sin(angle)+dy*Math.cos(angle)};
}

const FRAME_BAR={height:38,widths:{build:220,containers:330,objects:240,env:170}};
const frameBarWidth=item=>frameRoles(item).reduce((width,role)=>width+(FRAME_BAR.widths[role]||0),44);
// The title above a frame (.portfolio-frame-caption): 12px text in a 9px padding.
const CAPTION_HEIGHT=28;
const captionWidth=item=>[...(item.title||ui('프레임'))].reduce((width,letter)=>width+(letter>'\u2e80'?12:6.6),18);
// When connecting frames, their border stays reachable even if content overlaps it.
export function hitTestFrameBorder(index, point, world, scale = 1) {
  const pad=10/Math.max(.01,scale), pixel={x:point.x*world.width,y:point.y*world.height};
  const candidates=index.query({minX:point.x-pad/world.width,minY:point.y-pad/world.height,maxX:point.x+pad/world.width,maxY:point.y+pad/world.height});
  return candidates.filter(({item})=>{
    if(item?.kind!=='frame')return false;
    const x=(Number(item.x)||0)*world.width,y=(Number(item.y)||0)*world.height,w=(Number(item.width)||0)*world.width,h=(Number(item.height)||0)*world.height;
    if(w<=0||h<=0)return false;
    const p=unrotate(pixel,x+w/2,y+h/2,item.rotation),dx=Math.abs(p.x-(x+w/2)),dy=Math.abs(p.y-(y+h/2));
    return dx<=w/2+pad&&dy<=h/2+pad&&(Math.abs(dx-w/2)<=pad||Math.abs(dy-h/2)<=pad);
  }).sort((a,b)=>itemDepth(b.item)-itemDepth(a.item))[0]||null;
}

// Query only nearby bounds, then test the actual hit area. Shadows are not clickable.
// `accept` narrows the objects; with `undrawn`, also ones that nothing draws now.
export function hitTestVector(index, point, world, scale = 1, order = new Map(), representationScale = scale, gpuObject = () => null, { accept = null, undrawn = false } = {}) {
  const pad = 10 / Math.max(.01, scale);
  const candidates = index.query({minX:point.x-pad/world.width, minY:point.y-pad/world.height,
    // A frame's title lies above its box.
    maxX:point.x+pad/world.width, maxY:point.y+Math.max(pad,CAPTION_HEIGHT)/world.height});
  const pixel = {x:point.x*world.width, y:point.y*world.height};
  const hits = candidates.filter(({id, item}) => {
    if (accept && !accept(item, id)) return false;
    const drawn = gpuObject(id, item);
    if (!drawn && !undrawn && !isVectorItem(item) && !isRasterImage(item) && !isOverviewProxy(item,world,representationScale)) return false;
    if (item.kind === 'connector') {
      const geometry = connectorGeometry(item,index.items,world.width,world.height,index);
      return geometry?.points.some((p,i,points) => i && distance(pixel,points[i-1],p) <= pad)
        || [geometry?.start,geometry?.end].some(p=>p && Math.hypot(pixel.x-p.x,pixel.y-p.y)<=pad);
    }
    if (item.kind === 'stroke') {
      const geometry = strokeSelectionGeometry(item,world);
      if (!geometry) return false;
      const local = unrotate(pixel,geometry.x+geometry.width/2,geometry.y+geometry.height/2,item.rotation);
      local.x-=geometry.x;local.y-=geometry.y;
      return geometry.points.some((p,i,points)=>distance(local,i?points[i-1]:p,p)<=Math.max(pad,geometry.hitWidth/2));
    }
    const x=(Number(item.x)||0)*world.width,y=(Number(item.y)||0)*world.height;
    const w=drawn?drawn.width:(Number(item.width)||.14)*world.width,h=drawn?drawn.height:isRasterCode(item)?codePreviewHeight(item,world.height):(Number(item.height)||.12)*world.height;
    const local=unrotate(pixel,x+w/2,y+h/2,item.rotation);
    // Only a frame's border and caption take the pointer; its inside is canvas.
    if (item.kind === 'frame') {
      const near=local.x>=x-pad&&local.x<=x+w+pad&&local.y>=y-pad&&local.y<=y+h+pad;
      const inside=local.x>x+pad&&local.x<x+w-pad&&local.y>y+pad&&local.y<y+h-pad;
      if(local.x>=x&&local.x<=x+Math.min(w,captionWidth(item))&&local.y>=y-CAPTION_HEIGHT&&local.y<=y)return true;
      // A frame with controls carries them along its top edge.
      return near&&!inside||hasFrameControls(item)&&local.x>=x&&local.x<=x+Math.min(w,frameBarWidth(item))&&local.y>=y&&local.y<=y+Math.min(h,FRAME_BAR.height);
    }
    // A placer is the same: its border and its settings bar along the top (40px).
    if (item.kind === 'shape' && ['placer', 'storage-bin'].includes(item.runtimeRole)) {
      const near=local.x>=x-pad&&local.x<=x+w+pad&&local.y>=y-pad&&local.y<=y+h+pad;
      const inside=local.x>x+pad&&local.x<x+w-pad&&local.y>y+Math.max(pad,40)&&local.y<y+h-pad;
      return near&&!inside;
    }
    if (item.kind === 'shape' && item.shapeType === 'arrow') {
      const geometry = shapeArrowGeometry(w, h, item.bend, item.startHead, item.endHead, item);
      const relative = { x: local.x - x, y: local.y - y };
      if (geometry.curvePoints.some((p, i, points) => i && distance(relative, points[i - 1], p) <= Math.max(pad, shapeStrokeWidth(item) / 2))
        || geometry.heads.some(head => head.points.some(p => Math.hypot(relative.x - p.x, relative.y - p.y) <= pad))) return true;
    }
    if (local.x>=x && local.x<=x+w && local.y>=y && local.y<=y+h) return true;
    if (item.kind === 'shape' && item.shapeType !== 'arrow' && item.strokeEnabled !== false) {
      const relative = { x: local.x - x, y: local.y - y };
      return shapeOutlinePaths(item.shapeType, w, h, item).some(path => path.some((p, i) => i && distance(relative, path[i - 1], p) <= shapeStrokeWidth(item) / 2));
    }
    return false;
  });
  hits.sort((a,b)=>itemDepth(b.item)-itemDepth(a.item)
    || (order.get(b.id) ?? b.bounds.minY)-(order.get(a.id) ?? a.bounds.minY));
  return hits[0] || null;
}

/**
 * The object under the pointer while hidden ones can be selected. What is seen comes
 * first, so a hidden object never takes a click meant for something visible;
 * `hiddenFirst` (Alt) reaches one that lies over a visible object.
 */
export function hitTestWithHidden(index, point, world, scale, order, representationScale, gpuObject, isHidden, hiddenFirst = false) {
  const visible = () => hitTestVector(index, point, world, scale, order, representationScale, gpuObject, { accept: item => !isHidden(item) });
  const hidden = () => hitTestVector(index, point, world, scale, order, representationScale, gpuObject, { accept: item => isHidden(item), undrawn: true });
  return hiddenFirst ? hidden() || visible() : visible() || hidden();
}
