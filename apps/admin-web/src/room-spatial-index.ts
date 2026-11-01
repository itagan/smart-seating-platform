export type Bounds={minX:number;maxX:number;minZ:number;maxZ:number};
/** Immutable snapshot broad phase. Query order matches input order, including duplicate IDs. */
export class BoundsIndex<T> {
 private buckets=new Map<string,number[]>();private fallback:number[]=[];
 constructor(private items:readonly T[],private bounds:(item:T)=>Bounds,private cellSize=8){
  if(!Number.isFinite(cellSize)||cellSize<=0)throw Error('空间索引格尺寸不合法');
  items.forEach((item,index)=>{const cells=this.cells(bounds(item));if(!cells){this.fallback.push(index);return;}
   for(const cell of cells){if(!this.buckets.has(cell))this.buckets.set(cell,[]);this.buckets.get(cell)!.push(index);}
  });
 }
 private cells(b:Bounds){
  if(![b.minX,b.maxX,b.minZ,b.maxZ].every(Number.isFinite)||b.minX>b.maxX||b.minZ>b.maxZ)return undefined;
  const x0=Math.floor(b.minX/this.cellSize),x1=Math.floor(b.maxX/this.cellSize),z0=Math.floor(b.minZ/this.cellSize),z1=Math.floor(b.maxZ/this.cellSize);
  if(![x0,x1,z0,z1].every(Number.isSafeInteger)||(x1-x0+1)*(z1-z0+1)>4096)return undefined;
  const keys:string[]=[];for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++)keys.push(`${x},${z}`);return keys;
 }
 query(b:Bounds):T[]{const cells=this.cells(b);if(!cells)return [...this.items];
  const indices=new Set(this.fallback);for(const cell of cells)for(const i of this.buckets.get(cell)||[])indices.add(i);
  return [...indices].sort((a,b)=>a-b).map(i=>this.items[i]);
 }
}

/** Conservative cell range followed by the original exact clamped-center test. */
export function gridRange(b:Bounds,columns:number,rows:number,step:number){
 return {x0:Math.max(0,Math.floor(b.minX/step)-1),x1:Math.min(columns-1,Math.ceil(b.maxX/step)+1),z0:Math.max(0,Math.floor(b.minZ/step)-1),z1:Math.min(rows-1,Math.ceil(b.maxZ/step)+1)};
}
