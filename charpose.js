import * as THREE from 'three';

const norm = s => s.replace(/[.:\/\[\]]/g, '').toLowerCase();

// Mixamo skeletons name every joint differently from the stylised rigs, so the pose code works on
// one set of slot names and this table maps a Mixamo rig onto them.
const ALIAS = {
  mixamorighips: 'hips', mixamorigspine: 'abdomen', mixamorigspine1: 'torso', mixamorigspine2: 'chest',
  mixamorigneck: 'neck', mixamorighead: 'head', mixamorigheadtopend: 'head_end',
  mixamorigleftshoulder: 'shoulderl', mixamorigrightshoulder: 'shoulderr',
  mixamorigleftarm: 'upperarml', mixamorigrightarm: 'upperarmr',
  mixamorigleftforearm: 'lowerarml', mixamorigrightforearm: 'lowerarmr',
  mixamoriglefthand: 'handl', mixamorigrighthand: 'handr',
  mixamorigleftupleg: 'upperlegl', mixamorigrightupleg: 'upperlegr',
  mixamorigleftleg: 'lowerlegl', mixamorigrightleg: 'lowerlegr',
  mixamorigleftfoot: 'footl', mixamorigrightfoot: 'footr',
  mixamoriglefttoebase: 'footl_end', mixamorigrighttoebase: 'footr_end',
};
for (const [side, s] of [['left', 'l'], ['right', 'r']]) {
  for (const f of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
    for (let d = 1; d <= 4; d++) ALIAS['mixamorig' + side + 'hand' + f + d] = f + d + s;
  }
}
// The office team is rigged with plain Mixamo-style joint names and no prefix: Hips, Spine,
// Spine1, Spine2, LeftShoulder, LeftArm, LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot,
// LeftToeBase. Same skeleton, same slots, just without "mixamorig".
const PLAIN = {
  hips: 'hips', spine: 'abdomen', spine1: 'torso', spine2: 'chest', neck: 'neck', head: 'head',
  leftshoulder: 'shoulderl', rightshoulder: 'shoulderr', leftarm: 'upperarml', rightarm: 'upperarmr',
  leftforearm: 'lowerarml', rightforearm: 'lowerarmr', lefthand: 'handl', righthand: 'handr',
  leftupleg: 'upperlegl', rightupleg: 'upperlegr', leftleg: 'lowerlegl', rightleg: 'lowerlegr',
  leftfoot: 'footl', rightfoot: 'footr', lefttoebase: 'footl_end', righttoebase: 'footr_end',
};
for (const k in PLAIN) if (!ALIAS[k]) ALIAS[k] = PLAIN[k];


export function boneMap(root) {
  const b = {};
  root.traverse(n => { if (n.isBone || /_end$/i.test(n.name)) b[norm(n.name)] = n; });
  for (const k of Object.keys(b)) {
    const flat = k.replace(/^mixamorig\d*/, 'mixamorig');
    if (flat !== k && !b[flat]) b[flat] = b[k];
  }
  for (const k in ALIAS) if (b[k] && !b[ALIAS[k]]) b[ALIAS[k]] = b[k];
  // Renderpeople scans: joint numbers are inconsistent (middle_02 is numbered 00), so match the
  // pattern rather than a fixed name. This is the whole mapping for Carla, Eric and Nathan.
  const RP = [
    [/^hip_/, 'hips'], [/^spine_01/, 'abdomen'], [/^spine_02/, 'torso'], [/^spine_03/, 'chest'],
    [/^neck_/, 'neck'], [/^head_end/, 'head_end'], [/^head_/, 'head'],
  ];
  for (const sd of ['l', 'r']) {
    RP.push([new RegExp('^shoulder_' + sd + '_'), 'shoulder' + sd], [new RegExp('^upperarm_' + sd + '_'), 'upperarm' + sd],
      [new RegExp('^lowerarm_' + sd + '_'), 'lowerarm' + sd], [new RegExp('^hand_' + sd + '_'), 'hand' + sd],
      [new RegExp('^upperleg_' + sd + '_'), 'upperleg' + sd], [new RegExp('^lowerleg_' + sd + '_'), 'lowerleg' + sd],
      [new RegExp('^foot_' + sd + '_'), 'foot' + sd], [new RegExp('^ball_' + sd + '_'), 'foot' + sd + '_end']);
    for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) {
      for (let j = 1; j <= 3; j++) RP.push([new RegExp('^' + f + '_0' + j + '_' + sd + '_'), f + j + sd]);
      RP.push([new RegExp('^' + f + '_end_' + sd + '_'), f + '4' + sd]);
    }
  }
  for (const k in b) {
    for (const [re, slot] of RP) {
      if (re.test(k) && !b[slot]) { b[slot] = b[k]; break; }
    }
  }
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
  const lean = opts.lean ?? 0.10;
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
  const b = boneMap(root);
  root.traverse(o => {
    if (!o.isBone) return;
    p.setFromMatrixPosition(o.matrixWorld);
    out.minY = Math.min(out.minY, p.y);
    out.maxY = Math.max(out.maxY, p.y);
  });
  const at = k => (b[k] ? b[k].getWorldPosition(new THREE.Vector3()) : null);
  out.hips = at('hips'); out.head = at('head');
  for (const k of ['handl', 'handr']) { const v = at(k); if (v) out.hands.push(v); }
  for (const k of ['footl', 'footr']) { const v = at(k); if (v) out.feet.push(v); }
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
  aimBone(b['upperarml'], b['lowerarml'], V(-0.16, -0.97, 0.05));
  aimBone(b['upperarmr'], b['lowerarmr'], V(0.16, -0.97, 0.05));
  aimBone(b['lowerarml'], b['handl'], V(-0.10, -0.98, 0.16));
  aimBone(b['lowerarmr'], b['handr'], V(0.10, -0.98, 0.16));
  aimBone(b['handl'], b['index2l'], V(-0.06, -0.94, 0.32));
  aimBone(b['handr'], b['index2r'], V(0.06, -0.94, 0.32));
  root.updateMatrixWorld(true);
  return b;
}

// Two-bone arm IK: put the wrist at `target`, elbow toward `pole`, then set the hand's
// orientation explicitly (fingers along `dir`, back of the hand along `up`).
export function placeHand(b, side, opts) {
  const upper = b['upperarm' + side], lower = b['lowerarm' + side], hand = b['hand' + side];
  if (!upper || !lower || !hand) return false;
  upper.updateMatrixWorld(true);
  const S = new THREE.Vector3().setFromMatrixPosition(upper.matrixWorld);
  const E = new THREE.Vector3().setFromMatrixPosition(lower.matrixWorld);
  const W = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld);
  const L1 = S.distanceTo(E), L2 = Math.max(0.05, E.distanceTo(W));
  const T = new THREE.Vector3(...opts.target);
  const d = T.clone().sub(S);
  const dist = Math.min(d.length(), (L1 + L2) * 0.995);
  d.normalize();
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist)));
  const a = Math.acos(cosA);
  let E2;
  if (opts.elbowDrop != null) {
    // Elbow placed by height instead of by pole: a pole can only swing the elbow around the
    // shoulder-wrist axis, and for a seated arm at a desk that leaves it straight down under the
    // shoulder, which makes the forearm climb steeply to the keys. Sitting the elbow a fixed
    // distance under the wrist puts it forward and out the way a real typist's elbow sits, and the
    // forearm then runs nearly level along the desk.
    const aLen = (L1 * L1 + dist * dist - L2 * L2) / (2 * dist);
    const r = Math.sqrt(Math.max(0, L1 * L1 - aLen * aLen));
    const C = S.clone().add(d.clone().multiplyScalar(aLen));
    const e1 = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0));
    if (e1.lengthSq() < 1e-6) e1.set(1, 0, 0);
    e1.normalize();
    const e2 = new THREE.Vector3().crossVectors(d, e1).normalize();
    const wantY = T.y - opts.elbowDrop;
    let best = null, bestScore = Infinity;
    for (let i = 0; i < 96; i++) {
      const th = (i / 96) * Math.PI * 2;
      const h = e1.clone().multiplyScalar(Math.cos(th)).add(e2.clone().multiplyScalar(Math.sin(th)));
      const E = C.clone().add(h.multiplyScalar(r));
      const score = Math.abs(E.y - wantY) * 1.0 + Math.abs(E.x - S.x) * 0.25
        + (E.z > S.z + 0.02 ? (E.z - S.z - 0.02) * 1.5 : 0);
      if (score < bestScore) { bestScore = score; best = E; }
    }
    E2 = best;
  } else {
    const pole = new THREE.Vector3(...(opts.pole || [0, -1, 0])).normalize();
    let axis = new THREE.Vector3().crossVectors(d, pole);
    if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
    axis.normalize();
    const ed = d.clone().applyAxisAngle(axis, -a);
    E2 = S.clone().add(ed.multiplyScalar(L1));
  }
  aimBone(upper, lower, E2.clone().sub(S));
  aimBone(lower, hand, T.clone().sub(E2));
  hand.updateMatrixWorld(true);
  const yA = new THREE.Vector3(...opts.dir).normalize();
  const upRef = new THREE.Vector3(...(opts.up || [0, 1, 0]));
  const xA = new THREE.Vector3().crossVectors(yA, upRef).normalize();
  const zA = new THREE.Vector3().crossVectors(xA, yA).normalize();
  const m = new THREE.Matrix4().makeBasis(xA, yA, zA);
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  const pq = hand.parent.getWorldQuaternion(new THREE.Quaternion());
  hand.quaternion.copy(pq.invert().multiply(q));
  hand.updateMatrixWorld(true);
  return { wrist: hand.getWorldPosition(new THREE.Vector3()), axis: xA.clone() };
}


// Two-bone leg IK with a foot-plant: the ankle is driven to a world-space target, so a planted
// foot stays where it was put instead of sliding with the body.
export function placeLeg(b, side, target, opts = {}) {
  const upper = b['upperleg' + side], lower = b['lowerleg' + side], foot = b['foot' + side];
  if (!upper || !lower || !foot) return false;
  upper.updateMatrixWorld(true);
  const S = new THREE.Vector3().setFromMatrixPosition(upper.matrixWorld);
  const E = new THREE.Vector3().setFromMatrixPosition(lower.matrixWorld);
  const A = new THREE.Vector3().setFromMatrixPosition(foot.matrixWorld);
  const L1 = S.distanceTo(E), L2 = Math.max(0.05, E.distanceTo(A));
  const T = new THREE.Vector3(...target);
  const d = T.clone().sub(S);
  const dist = Math.min(d.length(), (L1 + L2) * 0.995);
  d.normalize();
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist)));
  const a = Math.acos(cosA);
  const pole = new THREE.Vector3(...(opts.pole || [0, 0, 1])).normalize();
  let axis = new THREE.Vector3().crossVectors(d, pole);
  if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
  axis.normalize();
  const ed = d.clone().applyAxisAngle(axis, -a);
  const E2 = S.clone().add(ed.multiplyScalar(L1));
  aimBone(upper, lower, E2.clone().sub(S));
  aimBone(lower, foot, T.clone().sub(E2));
  foot.updateMatrixWorld(true);
  if (opts.pitch != null) {
    // heel strike and toe off: pitch the foot around the hand-of-the-ankle side axis
    foot.rotateX(opts.pitch);
    foot.updateMatrixWorld(true);
  }
  return true;
}

// Curl a finger chain joint by joint. `dir` is the straight-ahead finger direction, `axis` the
// side axis of the hand; each joint bends a little further than the one before it.
export function curlFinger(b, name, side, dir, axis, bends, gather) {
  const chain = [b[name + '1' + side], b[name + '2' + side], b[name + '3' + side], b[name + '4' + side]];
  if (!chain[0]) return;
  let d = new THREE.Vector3(...dir).normalize();
  if (gather) d.lerp(new THREE.Vector3(...gather).normalize(), 0.55).normalize();
  for (let j = 0; j < 3; j++) {
    if (!chain[j] || !chain[j + 1]) break;
    d = d.clone().applyAxisAngle(axis, bends[j] || 0);
    aimBone(chain[j], chain[j + 1], d);
  }
}

// Aim a whole finger chain at a point (CCD): the knuckles follow, so the finger curls naturally
// instead of being bent by a fixed angle at every joint.
export function aimFingerAt(b, name, side, target) {
  const chain = [b[name + '1' + side], b[name + '2' + side], b[name + '3' + side], b[name + '4' + side]].filter(Boolean);
  if (chain.length < 2) return;
  const T = new THREE.Vector3(...target);
  for (let it = 0; it < 4; it++) {
    for (let j = chain.length - 2; j >= 0; j--) {
      const bp = new THREE.Vector3().setFromMatrixPosition(chain[j].matrixWorld);
      const dir = T.clone().sub(bp);
      if (dir.lengthSq() < 1e-8) continue;
      aimBone(chain[j], chain[j + 1], dir);
    }
  }
}
