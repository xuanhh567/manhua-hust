// 墨线后处理：场景先画到离屏贴图，再对 1/深度 做二阶差分出线（平面上为 0，轮廓和折角处出线），加纸张颗粒和暗角
import { THREE, C } from './ctx.js';

export function createPost(renderer, DPR){
  let rt;
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, cNear: { value: 0.3 }, cFar: { value: 420 }, thick: { value: DPR }, pixAng: { value: 0.0005 }, ink: { value: C('#2b211d') }, night: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel;
      uniform float cNear, cFar, thick, pixAng, night; uniform vec3 ink; varying vec2 vUv;
      float iz(vec2 uv){ float d = texture2D(tDepth, uv).x; return 1.0 / (-perspectiveDepthToViewZ(d, cNear, cFar)); }
      float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec2 o = texel * thick;
        float c = iz(vUv);
        float l = iz(vUv - vec2(o.x, 0.0)), r = iz(vUv + vec2(o.x, 0.0));
        float u = iz(vUv + vec2(0.0, o.y)), d = iz(vUv - vec2(0.0, o.y));
        float lap = abs(l + r - 2.0 * c) + abs(u + d - 2.0 * c);
        float e = lap / (c * thick * pixAng);
        float edge = smoothstep(0.9, 2.2, e);
        vec4 col = texture2D(tColor, vUv);
        vec3 lineCol = mix(col.rgb * 0.28, ink * mix(1.0, 0.55, night), 0.55);
        col.rgb = mix(col.rgb, lineCol, edge * 0.92);
        float g = h2(floor(gl_FragCoord.xy * 0.5)) - 0.5;
        col.rgb += g * 0.01;
        vec2 q = vUv - 0.5; col.rgb *= 1.0 - dot(q, q) * 0.38;
        gl_FragColor = vec4(col.rgb, 1.0);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

  function resize(){
    const w = Math.max(1, Math.floor(innerWidth * DPR)), h = Math.max(1, Math.floor(innerHeight * DPR));
    if (rt) rt.dispose();
    rt = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h) });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    rt.depthTexture.type = THREE.UnsignedIntType;
    mat.uniforms.tColor.value = rt.texture;
    mat.uniforms.tDepth.value = rt.depthTexture;
    mat.uniforms.texel.value.set(1 / w, 1 / h);
  }
  resize();

  return {
    uniforms: mat.uniforms,
    resize,
    render(world, camera, cur){
      const u = mat.uniforms;
      u.cNear.value = camera.near; u.cFar.value = camera.far;
      u.pixAng.value = THREE.MathUtils.degToRad(camera.fov) / rt.height;
      u.night.value = cur.night;
      renderer.setRenderTarget(rt); renderer.render(world, camera);
      renderer.setRenderTarget(null); renderer.render(scene, cam);
    },
  };
}
