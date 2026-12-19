import { getLocale } from '../i18n/locale.js';
import {hasRenderedAnimation,hasSettledAnimation} from './portfolio/portfolioModel.js';
import { gpuAnimatable } from './portfolio/gpuAnimation.js';
import { isDrawableCanvasItem } from './drawableItems.js';
import { itemSnapshot,changeItems,changedItemIds } from './itemSnapshots.js';
import { itemDepth } from './itemDepth.js';
import { isRasterContent as isRasterText } from './plainTextRaster.js';
import { overviewProxy, overviewProxyTier } from './sceneRepresentation.js';
import { isRasterImage, isVectorItem, needsVectorDom } from './vectorHitTest.js';
import { canUseGpuObject, gpuObjectProxy } from './gpuObjects/gpuObjectStore.js';
import { loadingProxy } from './sceneRepresentation.js';
import { connectorGeometry } from '../components/connectorGeometry.js';
import { hasCustomShapeRole } from './shapeRole.js';

const NO_LABELS=itemSnapshot({});
function sameTuples(before,after){
 if(before===after)return true;
 if(!before||!after||before.length!==after.length)return false;
 for(let i=0;i<before.length;i++)if(before[i]!==after[i])return false;
 return true;
}
function retainSnapshot(previous,next){
 if(!previous)return itemSnapshot(next);
 const changes={};for(const [id,item] of Object.entries(next))if(previous[id]!==item)changes[id]=item;
 for(const id of Object.keys(previous))if(!Object.hasOwn(next,id))changes[id]=null;
 return Object.keys(changes).length?changeItems(previous,changes):previous;
}
function mergeTuples(existing,added){
 added.sort((a,b)=>a[2].minY-b[2].minY);
 if(existing.some((entry,i)=>i&&existing[i-1][2].minY>entry[2].minY))existing.sort((a,b)=>a[2].minY-b[2].minY);
 const result=[];let a=0,b=0;
 while(a<existing.length&&b<added.length)result.push(existing[a][2].minY<=added[b][2].minY?existing[a++]:added[b++]);
 return result.concat(existing.slice(a),added.slice(b));
}
// Scene membership and static vector maps survive text/draft content updates.
// Only affected entries change; edit controls are a separate small DOM list.
export default class SceneViewModel {
  // `theme`: the page's; set it before `update`.
  constructor(){this.theme=undefined;this.entries=null;this.items=null;this.layers=new Map();this.byId=new Map();this.hitOrder=new Map();this.sorted=[];this.connectorIds=new Set();this.revision=0;this.representations=new Map();this.stats={resets:0,appends:0,updates:0,reasons:{}};}
  /**
   * `gpu` is the store of objects drawn by the GPU instead of the DOM. With `only`,
   * the GPU draws every object it can ({paint, handover}: see gpuOnlyMode below):
   * `domIds` are then the objects with DOM in the scene, and of those only `paint`
   * (and `handover` until its new capture is on screen) show it; the rest are
   * invisible shells carrying handles and controls. `labels` (connectorLabels.js) holds
   * the captured connector labels; without it they are DOM.
   */
  update(entries,items,world,scale,domIds,selected,routingRevision=0,index=null,quality='high',gpu=null,only=null){
    const gpuEntries=gpu?.getSnapshot()||null,gpuBefore=this.gpuEntries||null;this.gpu=gpu;this.gpuEntries=gpuEntries;
    const onlyKey=only?(only.exact?'E:':'')+[...only.paint].join('|')+'#'+[...only.handover].join('|'):'';
    if(onlyKey!==this.onlyKey){for(const id of [...(this.only?.paint||[]),...(this.only?.handover||[]),...(only?.paint||[]),...(only?.handover||[])])(this.onlyDirty||=new Set()).add(id);if(Boolean(only)!==Boolean(this.only)){this.entries=null;this.representations.clear();}}
    // (Cleared above: what waits for a capture has no picture, and without a GPU none would come.)
    const labelVersion=only?.labels?.getSnapshot()??-1;
    if(labelVersion!==this.labelVersion){this.labelVersion=labelVersion;for(const id of this.connectorIds)if(this.byId.get(id)?.tuple[1].label)(this.onlyDirty||=new Set()).add(id);}
    this.only=only;this.onlyKey=onlyKey;
    const locale=getLocale(),qualityChanged=this.quality!==quality||this.locale!==locale||this.drawnTheme!==this.theme;this.quality=quality;this.locale=locale;this.drawnTheme=this.theme;
    const selectionKey=[...selected].join('|'),domKey=[...domIds].join('|');
    const sameDisplay=!qualityChanged&&this.width===world.width&&this.height===world.height&&this.scale===scale;
    const appearanceDirty=new Set();for(const [before,after] of [[this.selected||new Set(),selected],[this.domIds||new Set(),domIds]]){for(const id of before)if(!after.has(id))appearanceDirty.add(id);for(const id of after)if(!before.has(id))appearanceDirty.add(id);}
    if(gpuEntries!==gpuBefore){for(const [id,entry] of gpuEntries||[])if(gpuBefore?.get(id)!==entry)appearanceDirty.add(id);for(const id of gpuBefore?.keys()||[])if(!gpuEntries?.has(id))appearanceDirty.add(id);}
    if(this.onlyDirty){for(const id of this.onlyDirty)appearanceDirty.add(id);this.onlyDirty=null;}
    const delta=entries.sceneDelta,append=this.entries!==entries&&delta&&delta.previous.deref()===this.entries&&sameDisplay&&delta.updated.every(entry=>this.byId.has(entry.id)&&itemDepth(items[entry.id]||entry.item)===this.byId.get(entry.id).depth)&&appearanceDirty.size===0;
    const reset=this.entries!==entries || !sameDisplay;
    const changed=reset?null:changedItemIds(this.items,items);
    if(append){
      this.stats.appends++;
      const patches=new Map();
      // Removals (e.g. erased strokes) are spliced out here. Rebuilding every layer
      // and re-diffing its snapshots per eraser sample made erasing O(scene).
      if(delta.removed.length)this.removeEntries(delta.removed,patches);
      for(const entry of [...delta.updated,...delta.added]){
        const tuple=this.entry(entry,items,world,index),[id,item]=tuple,depth=itemDepth(item);if(!isDrawableCanvasItem(item))continue;
        if(!this.layers.has(depth))this.layers.set(depth,{depth,objects:[],domObjects:[],vectors:itemSnapshot({}),inkItems:itemSnapshot({})});
        const layer=this.layers.get(depth),old=this.byId.get(id),sortIndex=old?.sortIndex??this.sorted.length,objectIndex=old?.objectIndex??layer.objects.length;
        this.sorted[sortIndex]=tuple;layer.objects[objectIndex]=tuple;this.byId.set(id,{depth,tuple,sortIndex,objectIndex});this.hitOrder.set(id,sortIndex);this.spatial.set(id,entry);
        if(item.kind==='connector')this.connectorIds.add(id);
        const representation=this.representation(id,item,domIds,selected,world,scale);
        if(!patches.has(depth))patches.set(depth,{vectors:{},inkItems:{}});
        patches.get(depth).vectors[id]=representation.vector||null;patches.get(depth).inkItems[id]=representation.ink?(representation.ink===true?item:representation.ink):null;
        const domAt=old?layer.domObjects.indexOf(old.tuple):-1,needs=this.needsDom(id,item,domIds,selected,world,scale);
        if(domAt>=0||needs){layer.domObjects=layer.domObjects.slice();if(domAt>=0){if(needs)layer.domObjects[domAt]=tuple;else layer.domObjects.splice(domAt,1);}else layer.domObjects.push(tuple);}
      }
      for(const [depth,changes] of patches){const layer=this.layers.get(depth);layer.vectors=changeItems(layer.vectors,changes.vectors);layer.inkItems=changeItems(layer.inkItems,changes.inkItems);}
      // Match a rebuild: depth 0 always exists, other emptied depths disappear.
      for(const [depth,layer] of this.layers)if(depth!==0&&!layer.objects.length)this.layers.delete(depth);
      this.revision++;
    }else if(reset || changed===null){
      this.stats.resets++;const reason=[this.entries===entries?'same':'entries',sameDisplay?'display':'lod',delta?'delta':'no-delta',delta?.previous.deref()===this.entries?'parent':'no-parent',delta?.updated.length||0,appearanceDirty.size,changed===null?'all':'diff'].join(':');this.stats.reasons[reason]=(this.stats.reasons[reason]||0)+1;
      const oldLayers=this.layers,oldById=this.byId,oldSorted=this.sorted;
      const sameGeometry=this.entries===entries&&this.items===items&&this.width===world.width&&this.height===world.height&&this.routingRevision===routingRevision;
      let sorted=oldSorted;
      if(!sameGeometry){
        const retained=new Map(),added=[];
        for(const entry of entries){const item=items[entry.id]||entry.item;if(!isDrawableCanvasItem(item))continue;const old=oldById.get(entry.id)?.tuple;
          if(old&&old[1]===item&&old[2]===entry.bounds&&(item.kind!=='connector'||this.routingRevision===routingRevision)&&this.width===world.width&&this.height===world.height)retained.set(entry.id,old);
          else added.push(this.entry(entry,items,world,index));
        }
        sorted=mergeTuples(oldSorted.filter(tuple=>retained.has(tuple[0])),added);
      }
      this.layers=new Map([[0,{depth:0,objects:[],domObjects:[],vectors:itemSnapshot({}),inkItems:itemSnapshot({})}]]);this.byId=new Map();this.connectorIds=new Set();
      this.sorted=sorted;
      const present=new Set();for(let i=0;i<sorted.length;i++)present.add(sorted[i][0]);for(const id of this.representations.keys())if(!present.has(id))this.representations.delete(id);
      const maps=new Map();
      for(const [sortIndex,tuple] of this.sorted.entries()){const [id,item]=tuple,depth=itemDepth(item);if(!this.layers.has(depth))this.layers.set(depth,{depth,objects:[],domObjects:[]});
        if(!maps.has(depth))maps.set(depth,{vectors:{},inkItems:{}});const layer=this.layers.get(depth),objectIndex=layer.objects.length;layer.objects.push(tuple);this.byId.set(id,{depth,tuple,sortIndex,objectIndex});if(item.kind==='connector')this.connectorIds.add(id);
        const representation=this.representation(id,item,domIds,selected,world,scale);
        if(representation.ink)maps.get(depth).inkItems[id]=representation.ink===true?item:representation.ink;else if(representation.vector)maps.get(depth).vectors[id]=representation.vector;
        if(this.needsDom(id,item,domIds,selected,world,scale))layer.domObjects.push(tuple);
      }
      for(const [depth,layer] of this.layers){const prevLayer=oldLayers.get(depth);layer.vectors=retainSnapshot(prevLayer?.vectors,maps.get(depth)?.vectors||{});layer.inkItems=retainSnapshot(prevLayer?.inkItems,maps.get(depth)?.inkItems||{});if(prevLayer&&sameTuples(prevLayer.domObjects,layer.domObjects))layer.domObjects=prevLayer.domObjects;}
      const hitOrder=new Map();for(let i=0;i<this.sorted.length;i++)hitOrder.set(this.sorted[i][0],i);
      this.hitOrder=hitOrder;this.revision++;
    }else if(changed.length || appearanceDirty.size || this.routingRevision!==routingRevision){
      const layerChanges=new Map();this.stats.updates++;const dirty=new Set([...changed,...appearanceDirty]);if(index?.changedIds && this.routingRevision!==routingRevision)for(const id of index.changedIds)dirty.add(id);if(this.routingRevision!==routingRevision)for(const id of this.connectorIds)dirty.add(id);

      for(const id of dirty){
        const old=this.byId.get(id);if(!old)continue;
        const item=items[id];if(!item || itemDepth(item)!==old.depth){this.entries=null;return this.update(entries,items,world,scale,domIds,selected,routingRevision,index,quality,gpu,only);}
        const spatial=index?.entries.get(id) || this.spatial?.get(id);
        const tuple=this.entry(spatial || {id,item,bounds:old.tuple[2]},items,world,index),layer=this.layers.get(old.depth),representation=this.representation(id,item,domIds,selected,world,scale);
        // Bounds can stay identical while a mutable R-tree entry's item changes.
        const position=old.objectIndex??layer.objects.indexOf(old.tuple);layer.objects[position]=tuple;
        const at=old.sortIndex??this.sorted.indexOf(old.tuple);this.sorted[at]=tuple;
        if(!layerChanges.has(old.depth))layerChanges.set(old.depth,{vectors:{},inkItems:{}});
        layerChanges.get(old.depth).vectors[id]=representation.vector||null;layerChanges.get(old.depth).inkItems[id]=representation.ink?(representation.ink===true?item:representation.ink):null;
        const was=layer.domObjects.indexOf(old.tuple),needs=this.needsDom(id,item,domIds,selected,world,scale);
        if(was>=0 || needs){layer.domObjects=layer.domObjects.slice();if(was>=0){if(needs)layer.domObjects[was]=tuple;else layer.domObjects.splice(was,1);}else layer.domObjects.push(tuple);}
        this.byId.set(id,{...old,tuple});
      }
      for(const [depth,changes] of layerChanges){const layer=this.layers.get(depth);layer.vectors=changeItems(layer.vectors,changes.vectors);layer.inkItems=changeItems(layer.inkItems,changes.inkItems);}
      this.revision++;
    }
    if(!append&&(this.entries!==entries || changed===null)){this.spatial=new Map(entries.map(entry=>[entry.id,entry]));}
    this.selected=selected;this.domIds=domIds;this.entries=entries;this.items=items;this.width=world.width;this.height=world.height;this.scale=scale;this.domKey=domKey;this.selectionKey=selectionKey;this.routingRevision=routingRevision;
    this.placeLabels(world);
    this.depthLayers=[...this.layers.values()].sort((a,b)=>a.depth-b.depth);return this;
  }
  /** The names on connectors the GPU draws (connectorLabels.js): `labels` of each layer. */
  placeLabels(world){
    const labels=this.only?.labels,byDepth=new Map();
    if(labels)for(const id of this.connectorIds){
      const entry=this.byId.get(id),[,item,,geometry]=entry.tuple;
      if(!item.label||this.only.paint.has(String(id))||!this.layers.get(entry.depth)?.vectors[id])continue;
      const name=labels.place(id,item,geometry,world);if(!name)continue;
      if(!byDepth.has(entry.depth))byDepth.set(entry.depth,{});byDepth.get(entry.depth)[name.id]=name.item;
    }
    const before=this.labelLayers||new Map();this.labelLayers=new Map();
    for(const [depth,layer] of this.layers){
      const placed=byDepth.get(depth);
      layer.labels=placed||before.has(depth)?retainSnapshot(before.get(depth),placed||{}):NO_LABELS;
      if(placed)this.labelLayers.set(depth,layer.labels);
    }
  }
  entry(entry,items,world,index=null){const item=items[entry.id]||entry.item;return [entry.id,item,entry.bounds,item.kind==='connector'?connectorGeometry(item,items,world.width,world.height,index):null];}
  // Without `gpu` this is a presentation, which keeps finished animations apart.
  // GPU-only: an animation the GPU plays (gpuAnimation.js) draws the object at rest.
  animates(item){return hasRenderedAnimation(item)&&!(this.gpu&&hasSettledAnimation(item))&&!(this.only&&gpuAnimatable(item));}
  /** Whether the GPU cannot draw `item` at all, so its DOM is what shows. */
  domOnly(item,id){
    return this.animates(item)||(item.kind==='connector'&&Boolean(item.label)&&(!this.only?.labels||this.only.labels.showsDom(id,item)))||!(isVectorItem(item)||isRasterImage(item)||isRasterText(item)||item.kind==='stroke'||canUseGpuObject(item));
  }
  gpuEntry(id,item,domIds,selected){
    if(!this.gpu||this.animates(item))return null;
    if(this.only){
      const key=String(id);
      if(this.only.paint.has(key))return null;
      // A handover shows its DOM until its new capture is on screen; others keep their last picture.
      const entry=this.only.handover.has(key)?this.gpu.get(id,item):this.gpu.get(id,item)||this.gpu.peek(id);
      return entry&&entry.phase!=='dom'?entry:null;
    }
    if(domIds.has(String(id))||selected.has(String(id)))return null;
    const entry=this.gpu.get(id,item);return entry&&entry.phase!=='dom'?entry:null;
  }
  /** Whether the DOM of `id` is what the viewer sees (not just a shell over the GPU picture). */
  showsDom(id,item){
    if(!this.only)return null;
    const key=String(id);
    if(this.only.paint.has(key)||this.domOnly(item,key))return true;
    if(this.only.handover.has(key)){const entry=this.gpu?.get(id,item);return !entry||entry.phase!=='gpu';}
    return false;
  }
  needsDom(id,item,domIds,selected,world,scale){
    if(this.only)return domIds.has(String(id))||this.showsDom(id,item);
    const entry=this.gpuEntry(id,item,domIds,selected);
    const resting=hasRenderedAnimation(item)&&!this.animates(item)?{...item,animationPlayback:undefined}:item;
    return entry?entry.phase==='both':needsVectorDom(id,resting,domIds,null,null,world,scale,this.quality);
  }
  removeEntries(ids,patches){
    const sortedFrom=[],layerFrom=new Map();
    for(const rawId of ids){
      const id=String(rawId),old=this.byId.get(id);if(!old)continue;
      const layer=this.layers.get(old.depth);
      if(layer){
        const at=layer.objects[old.objectIndex]===old.tuple?old.objectIndex:layer.objects.indexOf(old.tuple);
        if(at>=0){layer.objects.splice(at,1);layerFrom.set(old.depth,Math.min(layerFrom.get(old.depth)??at,at));}
        const domAt=layer.domObjects.indexOf(old.tuple);if(domAt>=0){layer.domObjects=layer.domObjects.slice();layer.domObjects.splice(domAt,1);}
        if(!patches.has(old.depth))patches.set(old.depth,{vectors:{},inkItems:{}});
        const patch=patches.get(old.depth);patch.vectors[id]=null;patch.inkItems[id]=null;
      }
      const sortAt=this.sorted[old.sortIndex]===old.tuple?old.sortIndex:this.sorted.indexOf(old.tuple);
      if(sortAt>=0){this.sorted.splice(sortAt,1);sortedFrom.push(sortAt);}
      this.byId.delete(id);this.hitOrder.delete(id);this.spatial?.delete(id);this.connectorIds.delete(id);this.representations.delete(id);
    }
    // Re-number only the entries after the first removed position.
    for(const [depth,from] of layerFrom){const objects=this.layers.get(depth).objects;for(let i=from;i<objects.length;i++){const entry=this.byId.get(objects[i][0]);if(entry)entry.objectIndex=i;}}
    if(sortedFrom.length){const from=Math.min(...sortedFrom);for(let i=from;i<this.sorted.length;i++){const id=this.sorted[i][0],entry=this.byId.get(id);if(entry)entry.sortIndex=i;this.hitOrder.set(id,i);}}
  }
  representation(id,item,domIds,selected,world,scale){
    // GPU-only: a shell is invisible, so the picture and the selection outline are the GPU's.
    const shown=this.showsDom(id,item),shell=shown===false&&domIds.has(String(id));
    const proxyTier=overviewProxyTier(item,world,scale,this.quality),locale=getLocale(),worldKey=world.width+':'+world.height+':'+locale+':'+(this.theme||'')+(shell?':shell':''),dom=shown===null?domIds.has(String(id)):shown,selection=selected.has(String(id))&&!shell,old=this.representations.get(id),entry=this.gpuEntry(id,item,domIds,selected);
    if(old&&old.gpuKey===entry?.key&&old.item===item&&old.proxyTier===proxyTier&&old.worldKey===worldKey&&old.dom===dom&&old.selection===selection)return old.result;
    if(this.animates(item)){const result={vector:null};this.representations.set(id,{item,proxyTier,worldKey,dom,selection,result});return result;}
    if(entry){let vector=gpuObjectProxy(item,entry,world);if(this.only&&selection)vector={...vector,__selectionOutline:true};const result={vector};this.representations.set(id,{item,proxyTier,worldKey,dom,selection,gpuKey:entry.key,result});return result;}
    if(item.kind==='stroke'){
      const result={ink:selection && !dom ? {...item,__selectionOutline:true} : item};
      this.representations.set(id,{item,proxyTier,worldKey,dom,selection,result});
      return result;
    }
    const exactOnly=Boolean(this.only?.exact);
    let vector=!hasCustomShapeRole(item) && ['shape','connector'].includes(item.kind) || (!exactOnly && isRasterText(item) && !dom)?item:null;
    if(!dom && (isRasterImage(item) || (!exactOnly && proxyTier!=='full')))vector=overviewProxy(item,world,scale,this.theme);
    // GPU-only (non-exact): until its capture arrives an object shows a GPU stand-in, never its DOM.
    // Exact GPU-only mode never shows simplified preview cards; it waits for the 1:1 DOM snapshot.
    if(!vector && !dom && this.only && !exactOnly)vector=loadingProxy(item,world,scale,this.theme);
    // A stand-in: an object the GPU draws from a capture it does not have yet.
    const standIn=Boolean(vector) && !dom && vector!==item && canUseGpuObject(item);
    if(vector && selection && !dom)vector={...vector,__selectionOutline:true};
    const result=standIn?{vector,standIn}:{vector};this.representations.set(id,{item,proxyTier,worldKey,dom,selection,result});return result;
  }
}
