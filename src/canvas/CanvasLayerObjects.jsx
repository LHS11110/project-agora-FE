import {canUseItem} from './permissions/access.js';
import { memo } from 'react';
import CanvasObject from './CanvasObject.jsx';
import { runsImage } from './containers/containerModel.js';
import { findConnectedCodeSource, isCodeVizObject } from './codeViz/codeVizModel.js';
const NO_EDITORS=[];
const EMPTY_CELLS=[];
const EMPTY_LINKS=[];
const NO_LINKS=new Map();

function visibleNotebookReferencesChanged(before,after){
  const oldItems=before.allItems||{},newItems=after.allItems||{};
  for(const [id,item] of after.objects||[]){
    if(item?.runtimeRole==='notebook'){
      for(const childId of item.notebookCellIds||[]){
        if(oldItems[childId]!==newItems[childId])return true;
      }
    }else if(item?.runtimeRole==='notebook-cell'){
      const parentId=String(item.notebookId||'');
      if(oldItems[parentId]!==newItems[parentId])return true;
    }else if(isCodeVizObject(item)){
      const prevSrc=findConnectedCodeSource(oldItems,id);
      const nextSrc=findConnectedCodeSource(newItems,id);
      if(prevSrc?.id!==nextSrc?.id||prevSrc?.code!==nextSrc?.code||prevSrc?.language!==nextSrc?.language||prevSrc?.filename!==nextSrc?.filename)return true;
    }
  }
  return false;
}

// Camera translation does not change object content or hit controls.
export default memo(function CanvasLayerObjects({presentation=false,pendingEntrance,access,canWriteItem=()=>true,canExecuteItem=()=>true,objects,allItems,domSelection,editingId,connectionStartId,world,scale,token,runtimeStore,selected,singleSelection,activeTool,dirtyItems,editorsByItem,actions,containerLinks=NO_LINKS,networkViews=NO_LINKS}) {
  return objects.map(([id,item,bounds,connectorCurve])=>{
    const notebookCells=item.runtimeRole==='notebook'?((item.notebookCellIds||[]).map(cellId=>({id:cellId,item:allItems?.[cellId]})).filter(entry=>entry.item?.runtimeRole==='notebook-cell')):EMPTY_CELLS;
    const notebookParent=item.runtimeRole==='notebook-cell'?allItems?.[item.notebookId]:null;
    const notebookSiblingCells=notebookParent?.notebookCellIds?.map(cellId=>({id:cellId,item:allItems?.[cellId]})).filter(entry=>entry.item?.runtimeRole==='notebook-cell')||EMPTY_CELLS;
    const notebookOrder=notebookParent?.notebookCellIds?.indexOf(id)+1||0;
    const containerImages=runsImage(item)?(containerLinks.get(String(id))||EMPTY_LINKS):EMPTY_LINKS;
    const connectedCode=isCodeVizObject(item)?findConnectedCodeSource(allItems,id):null;
    const networkView=networkViews.get(String(id))||null;
    return <CanvasObject presentationHidden={Boolean(pendingEntrance?.has(id))} mediaWritable={!item.locked&&canUseItem(item,access,'write')} readOnly={presentation||!canWriteItem(item)} canExecute={!presentation&&canExecuteItem(item)} key={id} id={id} item={item} notebookCells={notebookCells} notebookSiblingCells={notebookSiblingCells} notebookParent={notebookParent} notebookOrder={notebookOrder} notebookCellCount={notebookParent?.notebookCellIds?.length||0} containerImages={containerImages} connectedCode={connectedCode} networkView={networkView} bounds={bounds} connectorCurve={connectorCurve} viewSize={world} token={token} runtimeStore={runtimeStore} selected={selected.has(String(id))} allowSingleSelectionControls={singleSelection} activeTool={activeTool} connectionStartId={connectionStartId} editing={editingId===id && !item.locked && canWriteItem(item)} dirty={dirtyItems.has(String(id))} remoteEditors={editorsByItem.get(String(id)) || NO_EDITORS} {...actions} />;
  });
},(before,after)=>Object.keys(before).length===Object.keys(after).length&&Object.keys(after).every(key=>['scale','domSelection','allItems'].includes(key)||before[key]===after[key])&&!visibleNotebookReferencesChanged(before,after));
