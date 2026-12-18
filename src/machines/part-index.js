import {Box3,Vector3} from 'three';

// On imported glTF, use only explicit node/mesh extras. CAD object names and
// hierarchy order are not reliable indicators of what a part represents.
const keys=new Set(['spindle','table','tool','panel']);
export function indexInspectionParts(root){
  const boxes=new Map(),byMesh=new WeakMap();
  root.updateWorldMatrix(true,true);
  root.traverseVisible(mesh=>{
    if(!mesh.isMesh)return;
    let node=mesh;
    while(node&&node!==root&&!Object.hasOwn(node.userData,'minimomPart'))node=node.parent;
    const id=node?.userData.minimomPart;
    if(!keys.has(id))return;
    const source=mesh.isInstancedMesh||mesh.isSkinnedMesh?mesh:mesh.geometry;
    if(!source.boundingBox)source.computeBoundingBox();
    const box=source.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    if(box.isEmpty()||!Number.isFinite(box.getSize(new Vector3()).length()))return;
    byMesh.set(mesh,id);
    if(boxes.has(id))boxes.get(id).union(box);
    else boxes.set(id,box);
  });
  return {
    ids:[...keys].filter(id=>boxes.has(id)),
    forMesh:mesh=>byMesh.get(mesh),
    center:id=>boxes.get(id)?.getCenter(new Vector3()),
    extent:id=>boxes.get(id)?.getSize(new Vector3())
  };
}
