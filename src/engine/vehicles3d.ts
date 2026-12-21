/**
 * Low-poly 3D vehicles (vehicleStyle "3d").
 *
 * Each frame the current vehicle is rendered with three.js into a small offscreen canvas, seen from
 * the map camera's tilt and turned to the vehicle's heading, and the overlay then draws that image
 * at the vehicle's position. At icon size this looks the same as placing a model in the map scene,
 * but it works identically on the globe, on flat maps and through MapLibre's globe-to-mercator
 * transition, and it needs no MapLibre internals.
 *
 * Models are built from primitives in code: no downloaded assets. They face -Z (north), +Y is up,
 * and are about 1 unit long.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import type { Model3dKind } from './model3d';

/** Relative on-screen size of each model (the bus is the reference). */
const MODEL_SCALE: Record<Model3dKind, number> = { plane: 1.25, bus: 1, car: 0.85, ferry: 1.1, train: 1.1 };

/** Half-width of the scene captured in the image, in model units (models are ~1 unit long, scaled up to 1.25). */
export const FRAME_RADIUS = 0.82;

const GLASS = 0x1b2433;
const TYRE = 0x22262c;
const WHITE = 0xf4f6f8;

const mat = (color: THREE.ColorRepresentation) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, flatShading: true });


function wheel(r: number, width: number, x: number, y: number, z: number) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, width, 12), mat(TYRE));
  m.rotation.z = Math.PI / 2;
  m.position.set(x, y, z);
  return m;
}

/** Extrude a top-view outline (x, z) upwards by `height`, starting at `y`. */
function slab(points: [number, number][], height: number, color: THREE.ColorRepresentation, y = 0) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2); // shape's y -> -z, extrusion -> +y
  const m = new THREE.Mesh(geo, mat(color));
  m.position.y = y;
  return m;
}

/** Rounded box: the chunky, toy-like look all the models share. */
function rbox(w: number, h: number, l: number, radius: number, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0) {
  const r = Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, l / 2 - 0.001);
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, l, 3, r), mat(color));
  m.position.set(x, y, z);
  return m;
}

function buildBus(color: string) {
  const g = new THREE.Group();
  g.add(rbox(0.38, 0.36, 0.8, 0.08, color, 0, 0.24, 0)); // body: short and tall
  g.add(rbox(0.388, 0.11, 0.64, 0.04, GLASS, 0, 0.3, 0.04)); // side windows
  g.add(rbox(0.32, 0.15, 0.04, 0.03, GLASS, 0, 0.28, -0.39)); // big windscreen
  g.add(rbox(0.3, 0.05, 0.64, 0.025, WHITE, 0, 0.43, 0.02)); // roof cap
  for (const x of [-0.11, 0.11]) g.add(rbox(0.06, 0.04, 0.02, 0.01, 0xffe08a, x, 0.12, -0.4)); // headlights
  for (const z of [-0.24, 0.24]) for (const x of [-0.18, 0.18]) g.add(wheel(0.085, 0.06, x, 0.085, z));
  return g;
}

function buildCar(color: string) {
  const g = new THREE.Group();
  g.add(rbox(0.48, 0.2, 0.74, 0.08, color, 0, 0.17, 0)); // body
  g.add(rbox(0.4, 0.17, 0.4, 0.07, GLASS, 0, 0.32, 0.05)); // bubbly glasshouse
  g.add(rbox(0.36, 0.05, 0.3, 0.025, color, 0, 0.41, 0.06)); // roof
  for (const x of [-0.14, 0.14]) g.add(rbox(0.08, 0.05, 0.02, 0.015, 0xffe08a, x, 0.18, -0.37)); // headlights
  for (const z of [-0.22, 0.22]) for (const x of [-0.23, 0.23]) g.add(wheel(0.1, 0.08, x, 0.1, z));
  return g;
}

function buildPlane(color: string) {
  const g = new THREE.Group();
  // chubby capsule body with a round nose
  const fus = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.46, 6, 16), mat(WHITE));
  fus.rotation.x = Math.PI / 2;
  g.add(fus);
  g.add(rbox(0.14, 0.05, 0.1, 0.025, GLASS, 0, 0.08, -0.27)); // cockpit window
  // short, stubby wings and tailplane
  const wing: [number, number][] = [[0.08, -0.12], [0.4, 0.0], [0.42, 0.06], [0.4, 0.1], [0.08, 0.1], [-0.08, 0.1], [-0.4, 0.1], [-0.42, 0.06], [-0.4, 0.0], [-0.08, -0.12]];
  g.add(slab(wing, 0.045, WHITE, -0.04));
  const stab: [number, number][] = [[0.05, 0.22], [0.19, 0.3], [0.2, 0.35], [0.05, 0.36], [-0.05, 0.36], [-0.2, 0.35], [-0.19, 0.3], [-0.05, 0.22]];
  g.add(slab(stab, 0.035, WHITE, 0.0));
  // big rounded tail fin in the leg colour
  const fin = new THREE.Shape();
  fin.moveTo(0.16, 0);
  fin.lineTo(0.38, 0);
  fin.quadraticCurveTo(0.42, 0.24, 0.36, 0.3);
  fin.quadraticCurveTo(0.3, 0.32, 0.27, 0.27);
  fin.lineTo(0.16, 0);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.04, bevelEnabled: false, curveSegments: 8 });
  finGeo.translate(0, 0, -0.02); // centre the thickness on the body's centre line
  finGeo.rotateY(-Math.PI / 2); // shape x -> z
  const finMesh = new THREE.Mesh(finGeo, mat(color));
  finMesh.position.set(0, 0.06, 0);
  g.add(finMesh);
  // round engines in the leg colour
  for (const x of [-0.22, 0.22]) {
    const e = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.08, 4, 12), mat(color));
    e.rotation.x = Math.PI / 2;
    e.position.set(x, -0.07, -0.03);
    g.add(e);
  }
  return g;
}

function buildFerry(color: string) {
  const g = new THREE.Group();
  const hull: [number, number][] = [[0, -0.44], [0.13, -0.38], [0.21, -0.22], [0.22, 0.3], [0.19, 0.38], [-0.19, 0.38], [-0.22, 0.3], [-0.21, -0.22], [-0.13, -0.38]];
  g.add(slab(hull, 0.09, 0x23354f, 0)); // dark lower hull
  g.add(slab(hull, 0.07, WHITE, 0.09)); // white upper hull
  g.add(rbox(0.32, 0.13, 0.44, 0.05, WHITE, 0, 0.225, 0.06)); // cabin
  g.add(rbox(0.326, 0.04, 0.4, 0.02, GLASS, 0, 0.24, 0.06)); // cabin windows
  g.add(rbox(0.24, 0.1, 0.16, 0.04, WHITE, 0, 0.33, -0.06)); // bridge
  g.add(rbox(0.2, 0.035, 0.02, 0.012, GLASS, 0, 0.34, -0.14)); // bridge windows
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.14, 16), mat(color));
  funnel.position.set(0, 0.36, 0.17);
  g.add(funnel);
  return g;
}

function buildTrain(color: string) {
  const g = new THREE.Group();
  const roof = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.45);
  const w = 0.27;
  const h = 0.27;
  // lead car: rounded nose with a big sloping windscreen
  const leadL = 0.5;
  const leadZ = -0.2;
  g.add(rbox(w, h, leadL, 0.1, color, 0, h / 2 + 0.03, leadZ));
  g.add(rbox(w + 0.006, 0.07, leadL - 0.24, 0.03, GLASS, 0, 0.2, leadZ + 0.06)); // windows
  g.add(rbox(w - 0.06, 0.03, leadL - 0.22, 0.015, roof, 0, h + 0.04, leadZ + 0.07)); // roof
  const ws = rbox(w - 0.07, 0.025, 0.12, 0.012, GLASS, 0, h - 0.025, leadZ - leadL / 2 + 0.065);
  ws.rotation.x = -0.6; // lies on the rounded nose, sloping down towards the front
  g.add(ws);
  for (const x of [-0.08, 0.08]) g.add(rbox(0.05, 0.035, 0.02, 0.012, 0xffe08a, x, 0.11, leadZ - leadL / 2 - 0.004)); // headlights
  // second car, coupled right behind
  const carL = 0.36;
  const carZ = leadZ + leadL / 2 + 0.025 + carL / 2;
  g.add(rbox(w, h, carL, 0.07, color, 0, h / 2 + 0.03, carZ));
  g.add(rbox(w + 0.006, 0.07, carL - 0.1, 0.03, GLASS, 0, 0.2, carZ));
  g.add(rbox(w - 0.06, 0.03, carL - 0.08, 0.015, roof, 0, h + 0.04, carZ));
  return g;
}

const BUILDERS: Record<Model3dKind, (color: string) => THREE.Group> = {
  plane: buildPlane,
  bus: buildBus,
  car: buildCar,
  ferry: buildFerry,
  train: buildTrain,
};

export interface RenderOptions {
  kind: Model3dKind;
  color: string;
  /** Heading on the ground relative to the camera, radians clockwise; 0 = away from the camera. */
  yaw: number;
  /** Camera tilt, degrees: 0 looks straight down. */
  pitch: number;
  /** Output size in device pixels (the canvas is square). */
  px: number;
  /** Bank angle in radians (planes lean into turns). */
  roll?: number;
}

export class VehicleRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(16, 1, 0.1, 50);
  private holder = new THREE.Group();
  private models = new Map<string, THREE.Group>();

  constructor() {
    this.canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96a8, 1.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-1.5, 3, 1.2);
    this.scene.add(sun);
    this.scene.add(this.holder);
  }

  private model(kind: Model3dKind, color: string) {
    const key = `${kind}|${color}`;
    let m = this.models.get(key);
    if (!m) {
      m = BUILDERS[kind](color);
      m.scale.setScalar(MODEL_SCALE[kind]);
      this.models.set(key, m);
    }
    return m;
  }

  /** Render one vehicle; returns the canvas holding the image (valid until the next call). */
  render(o: RenderOptions): HTMLCanvasElement {
    const px = Math.max(16, Math.round(o.px));
    if (this.canvas.width !== px || this.canvas.height !== px) this.renderer.setSize(px, px, false);
    this.holder.clear();
    const m = this.model(o.kind, o.color);
    m.rotation.set(0, -o.yaw, 0, 'YXZ');
    m.rotation.z = o.roll ?? 0;
    this.holder.add(m);
    // camera south of the vehicle, looking north and down at the map's tilt
    const elev = THREE.MathUtils.degToRad(90 - Math.min(Math.max(o.pitch, 0), 85));
    const d = FRAME_RADIUS / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.camera.position.set(0, d * Math.sin(elev), d * Math.cos(elev));
    this.camera.up.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2 - elev);
    this.camera.lookAt(0, 0.08, 0);
    this.renderer.render(this.scene, this.camera);
    return this.canvas;
  }

  dispose() {
    this.renderer.dispose();
  }
}
