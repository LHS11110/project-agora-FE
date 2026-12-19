import { isRasterCode, codePreviewHeight } from './codePreviewMetrics.js';
import { isHtmlContent } from './content/contentPresentation.js';
import { contentSource } from './content/contentPresentation.js';
import { objectFontSize } from './objectSize.js';
import { readObjectStyle } from './styling/objectStyleModel.js';
import { richPreviewSignature } from './richPreviewRaster.js';
import { hasCustomShapeRole, shapeCustomRole } from './shapeRole.js';
const richKinds=new Set(['project','text','code','math','note','table','chart','value','question','image','link','pdf','user-group']);
const colors={project:'#dfe8f3',value:'#e4def7',text:'#e1e9e2',code:'#dce9df',math:'#e7def2',note:'#f3ebce',table:'#dfe6ef',chart:'#e6e1f4',question:'#eae3f8',image:'#eaded4',link:'#eaded4',pdf:'#eeded7','user-group':'#e7def2'};
function hasNotebookOutputs(item){
  if(item?.runtimeRole==='notebook-cell')return Boolean(item?.notebookResult?.error||item?.notebookResult?.outputs?.length);
  if(item?.runtimeRole==='notebook')return Boolean(item?.notebookResults&&Object.values(item.notebookResults).some(result=>result?.error||result?.outputs?.length));
  return false;
}
// Images draw from their downscaled raster preview at every scale; the
// full-resolution <img> mounts only while selected, so canvases of photos stay
// cheap to pan and zoom.
export const isRasterImage = item => item?.kind === 'image' && !item.runtimeRole && Boolean(item.src);
// Keep full crisp DOM/native rendering across readable scales; only sub-12px distant items use overview tiles.
export function isOverviewProxy(item,world,scale){
  if(isHtmlContent(item)||hasNotebookOutputs(item))return false;
  const heightValue=Number(item?.height)>0?item.height:isRasterCode(item)?codePreviewHeight(item,world.height)/world.height:0;
  if(!(richKinds.has(item?.kind)||hasCustomShapeRole(item)) || !(Number(item.width)>0 && heightValue>0))return false;
  const width=item.width*world.width*scale,height=heightValue*world.height*scale;
  const threshold=12;
  return Math.min(width,height)<threshold && width*height<threshold*threshold*2;
}
// Half-octave buckets prevent rebuilding every rich object on each wheel tick.
export function overviewScale(scale) {
  return 2 ** (Math.round(Math.log2(Math.max(.0001, Number(scale) || 1)) * 2) / 2);
}
export function overviewProxyTier(item, world, scale) {
  if (!isOverviewProxy(item, world, scale)) return 'full';
  return item?.kind === 'image' ? 'img' : 'ov';
}
/** `theme`: the page's, for cards drawn in its colours. */
export function overviewProxy(item, world, scale, theme){
  if(world&&!(Number(item.height)>0)&&isRasterCode(item))item={...item,height:codePreviewHeight(item,world.height)/world.height};
  const shadowProps = {
    shadowEnabled: item.shadowEnabled,
    shadowBlur: item.shadowBlur,
    shadowOpacity: item.shadowOpacity,
    shadowOffsetX: item.shadowOffsetX,
    shadowOffsetY: item.shadowOffsetY,
  };
  if (item.kind === 'image') {
    return { kind: 'shape', shapeType: 'rectangle',
      x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation, depth: item.depth,
      __imagePreview: item.src, cornerStyle: item.cornerStyle, imageFrameEnabled: Boolean(item.imageFrameEnabled),
      brush: item.brush, format: item.format, strokeEnabled: false, ...shadowProps };
  }
  if (!item.runtimeRole && ['text', 'code', 'math'].includes(item.kind)) {
    const text = contentSource(item);
    return { kind: 'text', renderMode: 'plain', x: item.x, y: item.y, width: item.width, height: item.height,
      rotation: item.rotation, depth: item.depth, fontSize: objectFontSize(item),
      text: text || ' ', color: item.kind === 'text' ? item.color : undefined,
      ...(item.kind === 'text' ? { automerge_snapshot: item.automerge_snapshot, automerge_changes: item.automerge_changes } : {}),
      ...shadowProps };
  }

  const customRole = shapeCustomRole(item);
  const overviewKind = customRole ? `runtime:${customRole}` : item.kind;
  const linkThumb = item.kind === 'link' ? (item.thumbnail || item.previewImage) : undefined;
  return {
    kind: 'shape',
    shapeType: 'rectangle',
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    rotation: item.rotation,
    cornerStyle: item.cornerStyle,
    fill: colors[item.kind] || '#f8fafc',
    color: item.color,
    strokeEnabled: false,
    depth: item.depth,
    brush: item.brush,
    format: item.format,
    __overviewKind: overviewKind,
    __previewKey: theme ? `${theme}|${richPreviewSignature(item)}` : richPreviewSignature(item),
    ...(theme ? { __previewTheme: theme } : {}),
    __overviewItem: item,
    ...(linkThumb ? { __imagePreview: linkThumb } : {}),
    ...shadowProps,
  };
}

/** Markdown reduced to the words it shows. */
export function markdownWords(source) {
  return String(source || '')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2');
}

/**
 * What the GPU shows for an object whose capture has not arrived yet, when the GPU
 * draws everything: its words in plain text, a frame's outline, or the overview card.
 */
export function loadingProxy(item, world, scale, theme) {
  if (item.kind === 'frame') {
    return { kind: 'shape', shapeType: 'rectangle', x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation, depth: item.depth,
      fill: '#ffffff', fillOpacity: 0, strokeEnabled: true, color: '#a99dc8', strokeWidth: 1.5, cornerStyle: 'sharp', shadowEnabled: false };
  }
  const proxy = overviewProxy(item, world, scale, theme);
  if (proxy?.kind === 'text' && item.kind === 'text') {
    const typography = readObjectStyle(item).typography || {}, source = String(proxy.text || '');
    const bold = /^\s*(?:#{1,6}\s|\*\*[\s\S]*\*\*\s*$|__[\s\S]*__\s*$)/.test(source);
    return { ...proxy, text: markdownWords(source) || ' ', __textAlign: typography.textAlign === 'justify' ? 'left' : typography.textAlign,
      __fontWeight: typography.explicit && typography.fontWeight !== 400 ? typography.fontWeight : bold ? 700 : undefined, __fontFamily: typography.fontFamily || undefined };
  }
  return proxy;
}
