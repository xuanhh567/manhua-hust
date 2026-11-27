// 天空渐变、太阳光晕、星星，以及场景后方的云
import { THREE, C, toon, mesh, rr, R } from './ctx.js';

export function createSky(scene){
  const U = {
    top: { value: C('#6f7fc9') }, horizon: { value: C('#ffc08a') }, bottom: { value: C('#8f7f8a') },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: C('#ffb36b') }, stars: { value: 0 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(320, 32, 16), new THREE.ShaderMaterial({
    uniforms: U, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 top, horizon, bottom, sunCol, sunDir; uniform float stars; varying vec3 vDir;
      float hash(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      void main(){
        vec3 d = normalize(vDir); float h = d.y;
        vec3 c = h > 0.0 ? mix(horizon, top, pow(clamp(h,0.0,1.0), 0.55)) : mix(horizon, bottom, clamp(-h*3.0,0.0,1.0));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c += sunCol * (pow(s, 40.0)*0.5 + smoothstep(0.9972, 0.9982, s)*1.4);
        vec3 g = floor(d*190.0);
        c += vec3(step(0.9962, hash(g)) * smoothstep(0.04, 0.3, h) * stars);
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  sky.renderOrder = -1; sky.frustumCulled = false;
  scene.add(sky);

  const cloudMat = toon('#ffffff');
  const clouds = [];
  for (let i = 0; i < 7; i++){
    const g = new THREE.Group();
    const n = 4 + Math.floor(R() * 3);
    for (let j = 0; j < n; j++){ const s = mesh(new THREE.IcosahedronGeometry(1, 1), cloudMat, false, false); const k = rr(1.6, 3.0); s.scale.set(k * 1.25, k * 0.8, k); s.position.set(j * 2.3 - n, rr(-0.4, 0.6), rr(-1, 1)); g.add(s); }
    g.position.set(rr(-90, 90), rr(30, 42), rr(-120, -50)); g.userData.v = rr(0.6, 1.3);
    scene.add(g); clouds.push(g);
  }
  const NIGHT_CLOUD = C('#8f9bc4');

  return {
    mesh: sky, uniforms: U,
    apply(cur){
      U.top.value.copy(cur.top); U.horizon.value.copy(cur.hor); U.bottom.value.copy(cur.bot);
      U.sunDir.value.copy(cur.dir); U.sunCol.value.copy(cur.glow); U.stars.value = Math.max(0, cur.night - 0.3) / 0.7;
      cloudMat.color.set('#ffffff').lerp(NIGHT_CLOUD, cur.night * 0.7);
    },
    update(dt, camera){
      sky.position.copy(camera.position);
      for (const c of clouds){ c.position.x += c.userData.v * dt; if (c.position.x > 100) c.position.x = -100; }
    },
  };
}
