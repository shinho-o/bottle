import * as T from '/deps/three/build/three.module.js';

export const width = 320;
export const height = 426;
const radians = T.MathUtils.degToRad;
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, height);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
const camera = new T.PerspectiveCamera(49, width / height, 0.01, 30);
const scene = new T.Scene();
const sky = new T.HemisphereLight(0xf4f5ff, 0xaaa093, 1.35);
scene.add(sky);
const key = new T.DirectionalLight(0xfff5e4, 2);
key.shadow.mapSize.set(512, 512);
key.shadow.bias = -0.001;
key.castShadow = true;
scene.add(key, key.target);

const shapes = {
  water500: { m: .215, color: 0xbdd9e4, cap: 0x286ccb, label: 0x44a8e1,
    points: [[0,.135],[.015,.144],[.06,.151],[.27,.153],[.29,.144],[.32,.153],[.40,.153],[.43,.143],[.46,.153],[.57,.153],[.60,.143],[.63,.153],[.73,.153],[.81,.125],[.9,.052],[.96,.051],[1,.052]] },
  water2l: { m: .32, color: 0xa2c8db, cap: 0x236853, label: 0x28aa83,
    points: [[0,.146],[.02,.16],[.21,.16],[.25,.149],[.29,.159],[.68,.159],[.77,.146],[.84,.108],[.91,.053],[1,.049]] },
  cola: { m: .235, color: 0x816052, cap: 0xd32621, label: 0xd32621,
    points: [[0,.107],[.02,.137],[.13,.15],[.25,.128],[.36,.124],[.44,.141],[.61,.139],[.72,.163],[.80,.149],[.89,.091],[.95,.052],[1,.047]] },
  tumbler: { m: .235, color: 0x946c87, cap: 0x352631, label: 0xc0adbd,
    points: [[0,.141],[.02,.158],[.12,.162],[.75,.18],[.90,.185],[.94,.188],[.98,.184],[1,.173]] },
};

function surface(color, roughness = .45) {
  return new T.MeshStandardMaterial({ color, roughness });
}

function floorTexture(index) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const bases = [[160,119,82], [173,180,183], [86,103,112], [194,191,178]];
  const [r,g,b] = bases[index];
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const seam = index === 0 ? y % 64 < 2 : index === 1 && (x < 2 || y < 2);
      const shade = seam ? -38 : ((x * 17 + y * 41 + x * y) % 23) - 11
        + (index === 0 ? 6 * Math.sin(y * .45 + Math.sin(x * .025)) : 0);
      ctx.fillStyle = `rgb(${r + shade},${g + shade},${b + shade})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(9, 9);
  map.anisotropy = 4;
  return map;
}

const floor = new T.Mesh(new T.PlaneGeometry(16, 16), surface(0xffffff, .82));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const floors = Array.from({ length: 4 }, (_, i) => floorTexture(i));

function labelTexture(color, type) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#fcfcf1';
  ctx.fillRect(0, 8, 512, 6); ctx.fillRect(0, 114, 512, 8);
  ctx.font = 'bold italic 37px sans-serif';
  for (const x of [10, 270]) ctx.fillText(type.startsWith('water') ? 'SPRING' : type === 'cola' ? 'Sparkling' : 'TRAVEL', x, 73);
  for (let x = 192; x < 254; x += 3) ctx.fillRect(x, 85, x % 5 ? 1 : 2, 21);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

const samples = {};
for (const [type, shape] of Object.entries(shapes)) {
  for (const fill of [.2, .65]) {
    for (const label of [false, true]) {
      const group = new T.Group();
      const measured = ([y, r]) => new T.Vector2(r * shape.m, y * shape.m);
      const shell = surface(shape.color, type === 'tumbler' ? .4 : .22);
      if (type !== 'tumbler') {
        shell.transparent = true;
        shell.opacity = type === 'cola' ? .52 : .4;
        shell.depthWrite = false;
      }
      function profile(points, material) {
        const mesh = new T.Mesh(new T.LatheGeometry(points.map(measured), 32), material);
        mesh.castShadow = true;
        group.add(mesh);
      }
      const inside = shape.points.filter(([y]) => y < fill).map(([y, r]) => [y + .004, r * .96]);
      const [y0, r0] = shape.points.findLast(([y]) => y < fill);
      const [y1, r1] = shape.points.find(([y]) => y >= fill);
      inside.push([fill, (r0 + (r1 - r0) * (fill - y0) / (y1 - y0)) * .96], [fill, 0]);
      if (type !== 'tumbler') profile(inside, surface(type === 'cola' ? 0x361711 : 0x91bac6, .15));
      profile([[0,0], ...shape.points, [1,0]], shell);
      const capRadius = shape.points.at(-1)[1] * 1.16 * shape.m;
      const capHeight = .06 * shape.m;
      const cap = new T.Mesh(new T.CylinderGeometry(capRadius, capRadius, capHeight, 32), surface(shape.cap, .52));
      cap.position.y = shape.m;
      cap.castShadow = true;
      group.add(cap);
      if (label) {
        const material = surface(0xffffff);
        material.map = labelTexture(shape.label, type);
        const band = shape.points.filter(([y]) => y >= .12 && y <= .80);
        profile(band.map(([y,r]) => [y,r + .004]), material);
      }
      scene.add(group);
      group.visible = false;
      samples[[type, fill, label]] = group;
    }
  }
}

const hand = new T.Mesh(new T.BoxGeometry(.103, .095, .041), surface(0xb47e67, .7));
hand.castShadow = true;
scene.add(hand);
let previous;

export function render(frame) {
  const { bottle, fill, label, state, pitch, roll, distance_m: distance, scene_id: variant } = frame;
  const shape = shapes[bottle];
  if (previous) previous.visible = false;
  const group = samples[[bottle, fill, label]];
  previous = group;
  group.visible = true;
  const tilt = { standing: 0, lying: 90, falling: 46 + variant * 8, held: 12 + variant * 7 }[state];
  const azimuth = radians(24 + variant * 49);
  const axis = new T.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
  group.quaternion.setFromAxisAngle(axis, radians(tilt));
  group.position.set(0, 0, 0);
  const bounds = new T.Box3().setFromObject(group, true);
  group.position.y = -bounds.min.y + (state === 'held' ? .16 : state === 'falling' ? .045 : .001);
  const center = bounds.getCenter(new T.Vector3()).add(group.position);
  const p = radians(pitch);
  camera.position.copy(center).add(new T.Vector3(0, distance * Math.sin(p), distance * Math.cos(p)));
  camera.lookAt(center);
  camera.rotateZ(radians(roll));
  hand.visible = state === 'held';
  hand.position.copy(center).add(new T.Vector3(.036, -.028, .042));
  hand.rotation.set(.12, .22, -.38);
  floor.material.map = floors[variant];
  scene.background = new T.Color([0xab9380, 0xe7dccd, 0x48565f, 0xaabbb3][variant]);
  key.position.set([1.1,-1.2,1.4,-.8][variant], [2.1,1.6,.9,2.8][variant], [1.6,.7,-1.2,1.3][variant]);
  key.intensity = [2.0,1.15,2.5,1.75][variant];
  sky.intensity = [1.35,1.9,.85,1.15][variant];
  renderer.render(scene, camera);
  return renderer.domElement;
}

export function* syntheticFrames() {
  for (const bottle of Object.keys(shapes))
    for (const state of ['standing', 'lying', 'falling', 'held'])
      for (let pitch = 0; pitch <= 75; pitch += 5)
        for (const roll of [-30, 0, 30])
          for (const distance_m of [.47, .75, 1.18])
            for (let scene_id = 0; scene_id < 2; scene_id++) {
              const phase = scene_id + (pitch / 5 + Number(roll === 0)) % 2 * 2;
              yield { source: 'synthetic', bottle, state, pitch, roll, distance_m, width, height,
                scene_id: phase, fill: phase % 2 === 0 ? .2 : .65, label: phase >= 2 };
            }
}
