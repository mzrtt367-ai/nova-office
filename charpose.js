import * as THREE from 'three';

const norm = s => s.replace(/[.:\/\[\]]/g, '').toLowerCase();

export function boneMap(root) {
  const b = {};
  root.traverse(n => { if (n.isBone || /_end$/i.test(n.name)) b[norm(n.name)] = n; });
  return b;
}

// Rotate a bone so the direction toward `child` matches a world-space direction.
export function aimBone(bone, child, dir) {
  if (!bone || !child) return;
  const bw = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  const cw = new THREE.Vector3().setFromMatrixPosition(child.matrixWorld);
  const cur = cw.clone().sub(bw);
  if (cur.lengthSq() < 1e-8) return;
  cur.normalize();
  const target = dir.clone().normalize();
  const delta = new THREE.Quaternion().setFromUnitVectors(cur, target);
  const worldQ = bone.getWorldQuaternion(new THREE.Quaternion());
  const newWorldQ = delta.multiply(worldQ);
  const parentQ = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(parentQ.invert().multiply(newWorldQ));
  bone.updateMatrixWorld(true);
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Aim the forearm at a direction, then tilt that direction upward until the wrist
// sits at targetY in world space. Keeps hands above the key plane instead of in it.
function aimUntilY(bone, child, dir, targetY, iters = 40) {
  if (!bone || !child || targetY == null) { aimBone(bone, child, dir); return; }
  const d = dir.clone().normalize();
  const p = new THREE.Vector3();
  for (let i = 0; i < iters; i++) {
    aimBone(bone, child, d);
    bone.updateMatrixWorld(true);
    p.setFromMatrixPosition(child.matrixWorld);
    if (p.y >= targetY) break;
    d.y += 0.05;
    d.normalize();
  }
}

// Seated-at-a-keyboard pose. Character faces +Z.
export function seatPose(root, opts = {}) {
  const b = boneMap(root);
  root.updateMatrixWorld(true);

  // spine: a slight forward lean over the keyboard
  const lean = opts.lean ?? 0.16;
  for (const [name, k] of [['abdomen', 0.45], ['torso', 0.33], ['chest', 0.22]]) {
    const bone = b[name];
    if (bone) { bone.rotation.x += lean * k * 3; }
  }
  root.updateMatrixWorld(true);

  // legs: thighs forward, shins down, feet forward
  const spread = opts.spread ?? 0.10;
  aimBone(b['upperlegl'], b['lowerlegl'], V(-spread, -0.06, 1));
  aimBone(b['upperlegr'], b['lowerlegr'], V(spread, -0.06, 1));
  aimBone(b['lowerlegl'], b['footl'], V(-0.03, -1, 0.06));
  aimBone(b['lowerlegr'], b['footr'], V(0.03, -1, 0.06));
  aimBone(b['footl'], b['footl_end'], V(-0.02, -0.15, 1));
  aimBone(b['footr'], b['footr_end'], V(0.02, -0.15, 1));

  // arms: elbows out and down, forearms forward onto the desk
  const reach = opts.reach ?? 1;
  aimBone(b['upperarml'], b['lowerarml'], V(-0.42, -0.72, 0.55 * reach));
  aimBone(b['upperarmr'], b['lowerarmr'], V(0.62, -0.66, 0.44 * reach));
  aimUntilY(b['lowerarml'], b['handl'], V(-0.34, -0.20, 0.90), opts.handY);
  aimUntilY(b['lowerarmr'], b['handr'], V(0.80, -0.16, 0.58), opts.handY);
  aimBone(b['handl'], b['index2l'], V(-0.08, -0.28, 0.95));
  aimBone(b['handr'], b['index2r'], V(0.30, -0.34, 0.90));

  // head: down toward the screen
  const head = b['head'];
  if (head) head.rotation.x += 0.10;

  root.updateMatrixWorld(true);
  return b;
}

// Supervisor: sitting upright, one hand raised in a presenting gesture.
export function supervisorPose(root) {
  const b = boneMap(root);
  root.updateMatrixWorld(true);
  for (const [name, k] of [['abdomen', 0.2], ['torso', 0.15], ['chest', 0.1]]) {
    if (b[name]) b[name].rotation.x += k;
  }
  root.updateMatrixWorld(true);
  aimBone(b['upperlegl'], b['lowerlegl'], V(-0.10, -0.05, 1));
  aimBone(b['upperlegr'], b['lowerlegr'], V(0.10, -0.05, 1));
  aimBone(b['lowerlegl'], b['footl'], V(-0.03, -1, 0.06));
  aimBone(b['lowerlegr'], b['footr'], V(0.03, -1, 0.06));
  aimBone(b['footl'], b['footl_end'], V(-0.02, -0.15, 1));
  aimBone(b['footr'], b['footr_end'], V(0.02, -0.15, 1));

  // right arm rests on the desk, left arm lifted and open
  aimBone(b['upperarmr'], b['lowerarmr'], V(0.34, -0.70, 0.62));
  aimBone(b['lowerarmr'], b['handr'], V(0.10, -0.34, 0.94));
  aimBone(b['handr'], b['index2r'], V(0.05, -0.35, 0.93));

  aimBone(b['upperarml'], b['lowerarml'], V(-0.55, -0.55, 0.62));
  aimBone(b['lowerarml'], b['handl'], V(-0.25, 0.42, 0.87));
  aimBone(b['handl'], b['index2l'], V(-0.20, 0.55, 0.81));

  if (b['head']) b['head'].rotation.x += 0.02;
  root.updateMatrixWorld(true);
  return b;
}

export function boneExtents(root) {
  const p = new THREE.Vector3();
  const out = { minY: Infinity, maxY: -Infinity, hips: null, head: null, hands: [], feet: [] };
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!o.isBone) return;
    p.setFromMatrixPosition(o.matrixWorld);
    out.minY = Math.min(out.minY, p.y);
    out.maxY = Math.max(out.maxY, p.y);
    const n = norm(o.name);
    if (n === 'hips') out.hips = p.clone();
    if (n === 'head') out.head = p.clone();
    if (n === 'handl' || n === 'handr') out.hands.push(p.clone());
    if (n === 'footl' || n === 'footr') out.feet.push(p.clone());
  });
  return out;
}

// Standing on both feet, arms down at the sides. Base for the walking manager.
export function standPose(root) {
  const b = boneMap(root);
  root.updateMatrixWorld(true);
  aimBone(b['upperlegl'], b['lowerlegl'], V(-0.05, -1, 0.02));
  aimBone(b['upperlegr'], b['lowerlegr'], V(0.05, -1, 0.02));
  aimBone(b['lowerlegl'], b['footl'], V(-0.02, -1, 0.10));
  aimBone(b['lowerlegr'], b['footr'], V(0.02, -1, 0.10));
  aimBone(b['footl'], b['footl_end'], V(-0.02, -0.2, 1));
  aimBone(b['footr'], b['footr_end'], V(0.02, -0.2, 1));
  aimBone(b['upperarml'], b['lowerarml'], V(-0.26, -0.94, 0.06));
  aimBone(b['upperarmr'], b['lowerarmr'], V(0.26, -0.94, 0.06));
  aimBone(b['lowerarml'], b['handl'], V(-0.16, -0.96, 0.20));
  aimBone(b['lowerarmr'], b['handr'], V(0.16, -0.96, 0.20));
  aimBone(b['handl'], b['index2l'], V(-0.06, -0.94, 0.32));
  aimBone(b['handr'], b['index2r'], V(0.06, -0.94, 0.32));
  root.updateMatrixWorld(true);
  return b;
}
