// 墨线后处理：场景先画到离屏贴图，再对 1/深度 做二阶差分出线（平面上为 0，轮廓和折角处出线），加纸张颗粒和暗角
// 远近分工：近处（3 m 内）抬高阈值，只压掉细折痕、外轮廓照样出线；远处阈值慢慢抬高，墨线随雾淡出，远景交给色块
import { THREE, C } from './ctx.js';

export function createPost(renderer, DPR){
  let rt;
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: null }, tDepth: { value: null }, texel: { value: new THREE.Vector2() }, cNear: { value: 0.3 }, cFar: { value: 420 },
      thick: { value: DPR }, pixAng: { value: 0.0005 }, ink: { value: C('#2b211d') }, night: { value: 0 },
      fogNear: { value: 110 }, fogFar: { value: 300 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      #include <packing>
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel;
      uniform float cNear, cFar, thick, pixAng, night, fogNear, fogFar; uniform vec3 ink; varying vec2 vUv;
      float iz(vec2 uv){ float d = texture2D(tDepth, uv).x; return 1.0 / (-perspectiveDepthToViewZ(d, cNear, cFar)); }
      float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec2 o = texel * thick;
        float c = iz(vUv);
        float l = iz(vUv - vec2(o.x, 0.0)), r = iz(vUv + vec2(o.x, 0.0));
        float u = iz(vUv + vec2(0.0, o.y)), d = iz(vUv - vec2(0.0, o.y));
        float lap = abs(l + r - 2.0 * c) + abs(u + d - 2.0 * c);
        float e = lap / (c * thick * pixAng);
        // 取五个采样里最近的深度：轮廓两侧（物体和它后面的天空或远景）按物体的距离算，线不会只剩一半
        float z = 1.0 / max(max(max(l, r), max(u, d)), c);
        // 阈值倍数：3 m 内抬到 2.2 倍（只压细折痕，轮廓处深度跳变大，e 远大于阈值，照样出线）；
        // 40–140 m 慢慢抬到 1.4 倍，远处树冠内部的碎线变少，楼的折角线（e 约 2）还留着大半
        float k = mix(2.2, 1.0, smoothstep(3.0, 10.0, z)) * (1.0 + 0.4 * smoothstep(40.0, 140.0, z));
        float edge = smoothstep(0.9 * k, 2.2 * k, e);
        // 墨线随雾淡出（大气透视），最多淡掉 75%
        edge *= 1.0 - 0.75 * smoothstep(fogNear, fogFar, z);
        vec4 col = texture2D(tColor, vUv);
        vec3 lineCol = mix(col.rgb * 0.28, ink * mix(1.0, 0.55, night), 0.55);
        col.rgb = mix(col.rgb, lineCol, edge * 0.92);
        gl_FragColor = vec4(col.rgb, 1.0);
        #include <colorspace_fragment>
        // 暗角和纸张颗粒放在 sRGB 编码之后：在线性空间里加，暗部会被编码曲线放大好几倍，夜景满屏噪点
        vec2 q = vUv - 0.5; gl_FragColor.rgb *= 1.0 - dot(q, q) * 0.34;
        float g = h2(floor(gl_FragCoord.xy * 0.5)) - 0.5;
        gl_FragColor.rgb += g * mix(0.014, 0.008, night);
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
      if (world.fog){ u.fogNear.value = world.fog.near; u.fogFar.value = world.fog.far; }
      renderer.setRenderTarget(rt); renderer.render(world, camera);
      renderer.setRenderTarget(null); renderer.render(scene, cam);
    },
  };
}
