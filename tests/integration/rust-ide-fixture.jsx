import React from 'react';
import {createRoot} from 'react-dom/client';
import CanvasIdeObject from '../../src/canvas/ide/CanvasIdeObject.jsx';

// Deliberately keep the disk snapshot behind the collaborative session.
const snapshot = {connected:true, directories:{'/':[]}, openFiles:{'/main.rs':{text:'fn main(){}'}},
  stagedSummary:{}, previewCache:{}, loadingDirs:{}};
const store = {
  ide:{getSnapshot:()=>snapshot, subscribe:()=>()=>{}, getSession:()=>({getText:()=>window.source})},
  executeTrace:window.runRust,
  openIdeService:(...args)=>{ window.opened=args; },
};
createRoot(document.querySelector('#app')).render(
  <CanvasIdeObject store={store} id="rusttest" item={{ideOpenPath:'/main.rs'}} selected canExecute/>
);
