// Generate the small, static resource cards from the same geometry used on the floor.
// Run from the repository root with the same Playwright installation as check-factory.
import {writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
  optimizeDeps:{noDiscovery:true},logLevel:'error'});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,
    args:['--enable-unsafe-swiftshader','--disable-background-networking']});
  const page=await browser.newPage();
  await page.route('**/preset-card',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Model preview</title>'}));
  await page.goto(server.resolvedUrls.local[0]+'preset-card');
  const cards=await page.evaluate(async()=>{
    const T=await import('/node_modules/three/build/three.module.js');
    const {RoomEnvironment}=await import('/node_modules/three/examples/jsm/environments/RoomEnvironment.js');
    const {createMachine}=await import('/src/machines/machine.js');
    const {presetShape}=await import('/src/machines/presets.js');
    const scene=new T.Scene(),w=480,h=316,renderer=new T.WebGLRenderer({antialias:true,alpha:true});
    renderer.setSize(w*3,h*3);
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.04;
    const generator=new T.PMREMGenerator(renderer),room=new RoomEnvironment();
    scene.environment=generator.fromScene(room,.034).texture;
    scene.environmentIntensity=.74;
    scene.add(new T.HemisphereLight(0xeaf2ff,0xb8d2e6,.78));
    for(const [x,y,z,intensity,color] of [[-3,6,4,2.15,0xfff8eb],[3,4,-5,1.15,0xe3f3ff],[2,1,6,.86,0xe0ecff]]){
      const light=new T.DirectionalLight(color,intensity);
      light.position.set(x,y,z);
      scene.add(light);
    }
    const result={};
    for(const [shape,width,depth,eye] of [['mill',3.55,2.34,[-.46,.29,1]],['horizontal',3.8,4.2,[-.51,.335,1]],
      ['generic',2.4,2,[-.52,.43,1]],['manual',2,1.5,[-.42,.94,1]]]){
      const obj=shape==='mill'?createMachine({kind:'mill',id:'VMC',detail:true}).root:presetShape(shape,'',width,depth);
      scene.add(obj);
      const camera=new T.OrthographicCamera(-1,1,1,-1,.01,70);
      camera.position.set(...eye).multiplyScalar(13);
      camera.lookAt(0,0,0);
      camera.updateMatrixWorld();
      obj.updateMatrixWorld(true);
      const bounds=new T.Box3(),point=new T.Vector3();
      obj.traverse(mesh=>{
        if(!mesh.isMesh)return;
        const matrix=new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
        const positions=mesh.geometry.attributes.position;
        for(let i=0;i<positions.count;i++)bounds.expandByPoint(point.fromBufferAttribute(positions,i).applyMatrix4(matrix));
      });
      const size=bounds.getSize(new T.Vector3()),c=bounds.getCenter(new T.Vector3());
      const scale=Math.max(size.x/(w-40),size.y/(h-35));
      camera.left=c.x-w*scale/2;camera.right=c.x+w*scale/2;
      camera.top=c.y+(h/2-5)*scale;camera.bottom=c.y-(h/2+5)*scale;
      camera.updateProjectionMatrix();
      renderer.render(scene,camera);
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d');
      ctx.save();
      ctx.translate(w*.525,h*.815);
      ctx.rotate(-.12);
      ctx.scale(1,.217);
      const shadow=ctx.createRadialGradient(0,0,7,0,0,w*.425);
      shadow.addColorStop(0,'rgba(19,40,65,0.32)');shadow.addColorStop(1,'rgba(22,44,68,0)');
      ctx.fillStyle=shadow;ctx.fillRect(-w/2,-w/2,w,w);ctx.restore();
      ctx.imageSmoothingQuality='high';ctx.drawImage(renderer.domElement,0,0,w,h);
      result[shape]=canvas.toDataURL('image/webp',.96).split(',')[1];
      scene.remove(obj);
    }
    renderer.dispose();
    return result;
  });
  for(const [shape,bytes] of Object.entries(cards)){
    await writeFile('src/assets/presets/'+shape+'.webp',Buffer.from(bytes,'base64'));
    console.log('Rendered',shape);
  }
}finally{
  await browser?.close();
  await server.close();
}
