// 天空渐变、太阳光晕、星星，以及场景后方的云
import { THREE, C, rr, R, tmp } from './ctx.js';
import { onArtStyle, styleDef } from './artstyle.js';

// opts：{ dpr }，星星按像素定大小
export function createSky(scene, opts = {}){
  const DPR = opts.dpr || 1;
  const U = {
    top: { value: C('#6f7fc9') }, horizon: { value: C('#ffc08a') }, bottom: { value: C('#8f7f8a') },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: C('#ffb36b') }, stars: { value: 0 },
  };
  // 地平线以下从 horizon 过渡到 bottom 放慢（-h*1.6），俯视的全景背景不再是一整片底色
  const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 16), new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 top, horizon, bottom, sunCol, sunDir; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h,0.0,1.0), 0.55)) : mix(horizon, bottom, clamp(-h*1.6,0.0,1.0));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c += sunCol * (pow(s, 40.0)*0.5 + smoothstep(0.9972, 0.9982, s)*1.4);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  sky.renderOrder = -1; sky.frustumCulled = false;
  scene.add(sky);

  // 星星：1–2 像素的点，不写深度（不被描边），会被楼和云挡住。y 下限取 -0.35，俯视的全景在底座四周也看得到
  const STAR_N = 700, sp = new Float32Array(STAR_N * 3), sc = new Float32Array(STAR_N * 3);
  for (let i = 0; i < STAR_N; i++){
    const y = rr(-0.35, 1), a = R() * 6.283, r = Math.sqrt(1 - y * y);
    sp.set([Math.cos(a) * r * 300, y * 300, Math.sin(a) * r * 300], i * 3);
    const b = R() < 0.15 ? 1 : rr(0.35, 0.75);   // 少数亮星，多数暗星
    sc.set([b, b, b], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: '#fff6e0', vertexColors: true, size: 1.6 * DPR, sizeAttenuation: false, transparent: true, depthWrite: false, fog: false }));
  stars.frustumCulled = false; stars.visible = false;
  scene.add(stars);

  // 云：积云结构（中间大、两侧小、底边大致齐平，再垫一个扁椭球压平底边），每朵一个 InstancedMesh，共 6 个 draw call
  // 不受光的平涂色，顶部亮、底部一档偏冷的暗色（两档硬分），写深度，外轮廓和团块之间由墨线勾出
  const cloudGeo = new THREE.IcosahedronGeometry(1, 2);
  const cloudShade = { value: C('#d9def0') };
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  cloudMat.onBeforeCompile = (sh) => {
    sh.uniforms.uShade = cloudShade;
    sh.vertexShader = 'varying float vCloudNy;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        // 非均匀缩放的法线要用逆转置：实例矩阵只有缩放和平移，按各轴缩放的平方除一下就是
        vec3 cn = normal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz));
        vCloudNy = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * cn).y;
      #else
        vCloudNy = normalize(mat3(modelMatrix) * normal).y;
      #endif`);
    sh.fragmentShader = 'varying float vCloudNy;\nuniform vec3 uShade;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb = mix(uShade, diffuseColor.rgb, step(-0.28, vCloudNy));`);
  };
  cloudMat.customProgramCacheKey = () => 'cloud';
  const { M, P, Q, S } = tmp;
  const clouds = [];
  for (let i = 0; i < 6; i++){
    const n = 5 + Math.floor(R() * 3);
    const inst = new THREE.InstancedMesh(cloudGeo, cloudMat, n + 1);
    const W0 = rr(7, 11);
    for (let j = 0; j < n; j++){
      const t = (j / (n - 1)) * 2 - 1;
      const k = rr(2.6, 3.4) * (1 - 0.5 * Math.abs(t));
      M.compose(P.set(t * W0 * 0.5 + rr(-0.6, 0.6), k * 0.9 - 0.9 - Math.abs(t) * 0.3, rr(-1.2, 1.2)), Q.identity(), S.set(k * 1.15, k * 0.9, k));
      inst.setMatrixAt(j, M);
    }
    M.compose(P.set(0, -0.5, 0), Q.identity(), S.set(W0 * 0.62, 0.5, 2.6)); inst.setMatrixAt(n, M);
    inst.castShadow = false; inst.receiveShadow = false;
    const g = new THREE.Group(); g.add(inst);
    g.position.set(rr(-90, 90), rr(30, 42), rr(-120, -50)); g.userData.v = rr(0.6, 1.3);
    scene.add(g); clouds.push(g);
  }
  // 有的画风（水墨、水彩）自己画天，三渲二的实心云摆上去像贴纸：画风定义里写 noClouds 就藏起来
  onArtStyle((s) => { const hide = !!styleDef(s)?.noClouds; for (const c of clouds) c.visible = !hide; });
  const WHITE = C('#ffffff'), NIGHT_CLOUD = C('#7d88b4');

  return {
    mesh: sky, uniforms: U, stars,
    apply(cur){
      U.top.value.copy(cur.top); U.horizon.value.copy(cur.hor); U.bottom.value.copy(cur.bot);
      U.sunDir.value.copy(cur.dir); U.sunCol.value.copy(cur.glow); U.stars.value = Math.max(0, cur.night - 0.3) / 0.7;
      stars.material.opacity = U.stars.value; stars.visible = U.stars.value > 0.01;
      // 云色跟着时段：地平线色提亮，带一点太阳光晕的颜色，夜里转灰蓝；底部暗档往半球光天空色偏
      cloudMat.color.copy(cur.hor).lerp(WHITE, 0.55).lerp(cur.glow, 0.15).lerp(NIGHT_CLOUD, cur.night * 0.75);
      cloudShade.value.copy(cloudMat.color).lerp(cur.hs, 0.35).multiplyScalar(0.84);
    },
    update(dt, camera){
      sky.position.copy(camera.position);
      stars.position.copy(camera.position);
      for (const c of clouds){ c.position.x += c.userData.v * dt; if (c.position.x > 100) c.position.x = -100; }
    },
  };
}
