import {PlaneGeometry} from 'three';
import {Reflector} from 'three/addons/objects/Reflector.js';

// A soft, low-opacity reflection over the epoxy floor. A small, single-sampled
// target and a lower update rate for stationary views keep this optional.
const shader={
  ...Reflector.ReflectorShader,
  name:'EpoxyReflection',
  fragmentShader:`
    uniform sampler2D tDiffuse;
    varying vec4 vUv;
    void main(){
      vec2 uv=vUv.xy/vUv.w;
      float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))));
      vec2 dx=vec2(.003+grain*.002,0.);
      vec2 dy=vec2(0.,.006+grain*.012);
      uv.y+=(grain-.5)*.006;
      vec4 reflection=texture2D(tDiffuse,uv)*.24;
      reflection+=.12*(texture2D(tDiffuse,uv+dx)+texture2D(tDiffuse,uv-dx));
      reflection+=.12*(texture2D(tDiffuse,uv+dy)+texture2D(tDiffuse,uv-dy));
      reflection+=.07*(texture2D(tDiffuse,uv+dx+dy)+texture2D(tDiffuse,uv-dx+dy)
                       +texture2D(tDiffuse,uv+dx-dy)+texture2D(tDiffuse,uv-dx-dy));
      gl_FragColor=vec4(reflection.rgb,.23*reflection.a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
};

export function floorReflection(scene,renderer){
  let floor,lastCapture=-Infinity,refresh=false,width=24,depth=22;
  const supported=renderer.extensions.has('EXT_color_buffer_float');
  function enable(enabled){
    if(!enabled&&floor){
      floor.removeFromParent();
      floor.geometry.dispose();
      floor.dispose();
      floor=null;
    }
    if(!enabled||floor||!supported)return;
    floor=new Reflector(new PlaneGeometry(23.99,21.99),{
      textureWidth:640,textureHeight:640,multisample:0,clipBias:.001,shader
    });
    floor.rotation.x=-Math.PI/2;
    floor.scale.set(width/24,depth/22,1);
    floor.position.y=.004;
    floor.renderOrder=-4;
    floor.material.transparent=true;
    floor.material.depthWrite=false;
    const capture=floor.onBeforeRender;
    floor.onBeforeRender=function(...args){
      if(!refresh)return;
      refresh=false;
      capture.apply(this,args);
    };
    scene.add(floor);
    lastCapture=-Infinity;
  }
  function update(time,dirty,show){
    if(!floor)return;
    floor.visible=show;
    if(show&&(dirty||time-lastCapture>=100)){
      refresh=true;lastCapture=time;
    }
  }
  function setRoom(room){
    width=room.width;depth=room.depth;
    floor?.scale.set(width/24,depth/22,1);
  }
  return {enable,update,setRoom};
}
