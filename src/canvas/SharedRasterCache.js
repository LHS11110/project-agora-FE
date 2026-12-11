// Retain bounded, unreferenced bitmaps so a quick pan back doesn't rasterize again.
// Live resources are owned by records; eviction never invalidates a visible sprite.
export default class SharedRasterCache {
  // Idle bitmaps occupy atlas slots and GPU textures, so the reserve is bounded. It
  // has to hold what zooming into part of a canvas leaves behind: objects missing
  // from it are blank until redrawn when zooming back out.
  constructor(dispose, maxIdlePixels = 24_000_000, maxIdleEntries = 1024) {
    this.dispose=dispose;this.maxIdlePixels=maxIdlePixels;this.maxIdleEntries=maxIdleEntries;
    this.live=new Map();this.idle=new Map();this.idlePixels=0;this.byContent=new Map();
  }
  /** `content` names what is drawn, whatever its resolution (see `find`). */
  acquire(key, create, content = null) {
    let resource=this.live.get(key) || this.idle.get(key);
    if(resource && !resource.refs){this.idle.delete(key);this.idlePixels-=resource.pixels;}
    if(!resource){const raster=create();resource={key,raster,refs:0,pixels:raster.canvas.width*raster.canvas.height,content};if(content!==null){if(!this.byContent.has(content))this.byContent.set(content,new Set());this.byContent.get(content).add(resource);}}
    resource.refs++;this.live.set(key,resource);return resource;
  }
  release(resource) {
    if(--resource.refs) return;
    this.live.delete(resource.key);this.idle.set(resource.key,resource);this.idlePixels+=resource.pixels;
    while(this.idlePixels>this.maxIdlePixels || this.idle.size>this.maxIdleEntries){
      const [key,old]=this.idle.entries().next().value;
      this.idle.delete(key);this.idlePixels-=old.pixels;this.forget(old);this.dispose(old);
    }
  }
  forget(resource){const set=this.byContent.get(resource.content);if(set?.delete(resource)&&!set.size)this.byContent.delete(resource.content);}
  /** The best existing raster of `content` that `score` accepts (score > 0). */
  find(content, score) {
    let best=null,bestScore=0;
    for(const resource of this.byContent.get(content)||[]){const value=score(resource);if(value>bestScore){best=resource;bestScore=value;}}
    return best;
  }
  destroy(){this.byContent.clear();for(const resource of [...this.live.values(),...this.idle.values()])this.dispose(resource);this.live.clear();this.idle.clear();this.idlePixels=0;}
}
