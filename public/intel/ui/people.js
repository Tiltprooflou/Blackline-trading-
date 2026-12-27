// Eighty-three figures drawn with ten instanced meshes. Each one is a real agent from org.js: there are no extras.
import * as T from '../vendor/three.js';
import { rng, clamp } from '../core/util.js';

const J0 = { lp: 0.12, lr: 0.1, le: 0.25, rp: 0.12, rr: 0.1, re: 0.25, lean: 0, hp: 0, hy: 0, sit: 0, card: 0 };
export const POSES = {
  idle: {}, listen: { lp: 0.5, le: 1.5, lr: -0.25, rp: 0.5, re: 1.5, rr: -0.25 }, write: { lp: 0.62, le: 1.25, lr: -0.12, rp: 0.75, re: 1.35, rr: -0.35, hp: 0.5, lean: 0.06, card: 1 }, hold: { lp: 0.55, le: 1.35, lr: 0, card: 1 },
  speak: { rp: 0.95, re: 1.15, rr: 0.25, lp: 0.5, le: 1.3, card: 1, hp: -0.06 }, point: { rp: 1.5, re: 0.08, rr: 0.05, lp: 0.45, le: 1.2, card: 1, lean: 0.08 },
  buy: { lp: 2.35, le: 1.5, lr: 0.18, rp: 2.35, re: 1.5, rr: 0.18, hp: -0.12 }, sell: { lp: 2.2, le: 0.35, lr: 0.22, rp: 2.2, re: 0.35, rr: 0.22, hp: -0.12, lean: 0.06 }, rule: { rp: 2.7, re: 0.2, rr: 0.1, lp: 0.4, le: 1.1, hp: -0.1 },
  desk: { lp: 0.85, le: 0.75, lr: -0.05, rp: 0.85, re: 0.75, rr: -0.05, hp: 0.22, sit: 1 }, deskTalk: { rp: 1.1, re: 1.1, rr: 0.3, lp: 0.8, le: 0.8, sit: 1 }, strike: { rp: 2.9, re: 0.4, rr: 0.2, lp: 0.3, le: 0.6, lean: 0.16 },
};
const SKIN = ['#f0c8a6', '#d9a17a', '#b97a50', '#8a5535', '#5d3a26', '#e6b692', '#c98f63'], HAIR = ['#17130f', '#2b1d14', '#4a3020', '#6e4a2c', '#8d8a86', '#1d1d22', '#a37b45', '#3a2219'];

export class People {
  constructor(world, list, { low = false } = {}) {
    const n = list.length, seg = low ? 7 : 12, G = (g, x = 0, y = 0, z = 0) => g.translate(x, y, z), mat = (o = {}) => new T.MeshLambertMaterial(o), im = (g, m, k) => { const q = new T.InstancedMesh(g, m, n * k); q.instanceMatrix.setUsage(T.DynamicDrawUsage); q.frustumCulled = false; world.add(q); return q; };
    const coat = new T.LatheGeometry([[0.0, -0.14], [0.175, -0.14], [0.172, 0.0], [0.158, 0.16], [0.185, 0.38], [0.2, 0.47], [0.15, 0.55], [0.062, 0.6], [0.05, 0.66], [0, 0.66]].map(([x, y]) => new T.Vector2(x, y)), low ? 9 : 16); coat.scale(1.06, 1, 0.68);
    this.p = {
      leg: im(G(new T.CapsuleGeometry(0.078, 0.68, 2, seg), 0, -0.42), mat({ color: '#ffffff' }), 2), shoe: im(new T.BoxGeometry(0.11, 0.08, 0.26).translate(0, -0.83, 0.05), mat({ color: '#17181c' }), 2), coat: im(coat, mat({ color: '#ffffff' }), 1), arm: im(G(new T.CapsuleGeometry(0.058, 0.2, 2, seg), 0, -0.13), mat({ color: '#ffffff' }), 2), fore: im(G(new T.CapsuleGeometry(0.05, 0.18, 2, seg), 0, -0.12), mat({ color: '#ffffff' }), 2), hand: im(new T.SphereGeometry(0.052, seg, 6).scale(0.8, 1.25, 0.6).translate(0, -0.27, 0), mat({ color: '#ffffff' }), 2),
      head: im(new T.SphereGeometry(0.115, seg + 2, 10).scale(0.9, 1.16, 1), mat({ color: '#ffffff' }), 1), eyes: im(T.mergeGeometries([-1, 1].map((s) => new T.SphereGeometry(0.0135, 6, 5).translate(s * 0.042, 0.012, 0.106))), new T.MeshBasicMaterial({ color: '#15120f' }), 1), hair: im(new T.SphereGeometry(0.125, seg + 2, 8, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.93, 1.12, 1.04).rotateX(-0.32), mat({ color: '#ffffff' }), 1), badge: im(new T.BoxGeometry(0.1, 0.075, 0.02).translate(-0.085, 0.36, 0.132), new T.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), 1), card: im(new T.BoxGeometry(0.15, 0.2, 0.012).translate(0, -0.33, 0.06), new T.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), 1),
    };
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(0,0,0,.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    this.p.shade = im(new T.PlaneGeometry(1.15, 1.15).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false }), 1); this.p.shade.renderOrder = 1;
    this.list = list.map((a, i) => { const r = rng(1000 + i * 77), skin = new T.Color(SKIN[Math.floor(r.u() * SKIN.length)]), hair = new T.Color(HAIR[Math.floor(r.u() * HAIR.length)]), k = 1.18 * (0.95 + r.u() * 0.11), jacket = new T.Color(a.jacket), dark = jacket.clone().multiplyScalar(0.86), o = { ...a, i, k, pos: a.pos.clone(), home: a.pos.clone(), yaw: a.yaw, homeYaw: a.yaw, yawTo: a.yaw, pose: a.rest || 'idle', rest: a.rest || 'idle', J: { ...J0, ...POSES[a.rest || 'idle'] }, ph: r.u() * 9, sp: 0.8 + r.u() * 0.5, path: null, look: null, gait: 0, energy: 0 };
      const set = (m, q, col) => this.p[m].setColorAt(q, col), trouser = new T.Color(a.trouser || '#33373f'); for (const s of [0, 1]) { set('leg', i * 2 + s, trouser); set('shoe', i * 2 + s, new T.Color('#ffffff')); set('arm', i * 2 + s, dark); set('fore', i * 2 + s, dark); set('hand', i * 2 + s, skin); }
      set('coat', i, jacket); set('head', i, skin); set('hair', i, hair); set('badge', i, new T.Color(a.badge)); set('card', i, new T.Color('#efe9dc')); return o; });
    this.by = new Map(this.list.map((o) => [o.id, o])); this.t = 0;
  }
  get(id) { return this.by.get(id); }
  pose(id, name) { const o = this.get(id); if (o) o.pose = name; }
  face(id, at) { const o = this.get(id); if (o) o.look = at ? at.clone?.() ?? at : null; }
  walk(id, pts, end, speed = 4.2) { const o = this.get(id); if (o) o.path = { pts: pts.map((p) => p.clone()), end, speed }; }
  place(id, p, yaw) { const o = this.get(id); if (o) { o.pos.copy(p); o.yaw = o.yawTo = yaw; o.path = null; } }
  headAt(o, out = new T.Vector3()) { return out.set(o.pos.x, o.pos.y + (o.J.sit > 0.5 ? 1.55 : 1.98) * o.k * 0.93, o.pos.z); }
  tint(id, color) { const o = this.get(id); if (o) { this.p.card.setColorAt(o.i, new T.Color(color)); this.p.card.instanceColor.needsUpdate = true; } }
  update(dt, still) {
    this.t += dt; const t = this.t, ease = still ? 1 : 1 - Math.exp(-dt * 7), R = _r, m = _m, q = _q, v = _v;
    for (const o of this.list) {
      let moving = false;
      if (o.path) { const a = o.path.pts[0]; v.copy(a).sub(o.pos); const d = v.length(), s = still ? 1e9 : o.path.speed * dt; if (d <= s) { o.pos.copy(a); o.path.pts.shift(); if (!o.path.pts.length) { const e = o.path.end; o.path = null; if (e) { o.yawTo = e.yaw ?? o.yawTo; if (e.pose) o.pose = e.pose; e.done?.(); } } } else { o.pos.addScaledVector(v.multiplyScalar(1 / d), s); o.yawTo = Math.atan2(v.x, v.z); moving = true; } }
      const to = { ...J0, ...POSES[o.pose] }; if (o.look && !moving) { const w = Math.atan2(o.look.x - o.pos.x, o.look.z - o.pos.z); let d = wrap(w - (o.path ? o.yaw : o.yawTo)); to.hy = clamp(d, -1.1, 1.1); if (Math.abs(d) > 1.1 && !to.sit) o.yaw += wrap(w - o.yaw) * ease * 0.5; else o.yaw += wrap(o.yawTo - o.yaw) * ease * 0.6; } else o.yaw += wrap(o.yawTo - o.yaw) * ease;
      const act = still ? 0 : 1, s1 = Math.sin(t * 1.3 * o.sp + o.ph) * act, s2 = Math.sin(t * 7.5 * o.sp + o.ph) * act, s3 = Math.sin(t * 3.1 * o.sp + o.ph * 2) * act;
      if (moving) { o.gait += dt * o.path?.speed * 2.6 || 0; const g = Math.sin(o.gait); to.lp = 0.15 - g * 0.55; to.rp = 0.15 + g * 0.55; to.le = to.re = 0.45; to.sit = 0; to.card = 0; o.leg = g * 0.62; } else o.leg = (o.leg || 0) * (1 - ease);
      if (o.pose === 'write' || (o.pose === 'desk' && Math.sin(t * 0.4 + o.ph) > -0.2)) { to.rp += s2 * 0.06; to.re += s2 * 0.09; to.lp += o.pose === 'desk' ? -s2 * 0.05 : 0; }
      if (o.pose === 'speak' || o.pose === 'deskTalk') { to.rp += s3 * 0.28; to.re += Math.sin(t * 4.4 + o.ph) * 0.3 * act; to.hy += s1 * 0.15; }
      if (o.pose === 'buy') { to.le += s2 * 0.35; to.re += s2 * 0.35; } if (o.pose === 'sell') { to.lp += s2 * 0.2; to.rp += s2 * 0.2; }
      const J = o.J; for (const k in J0) J[k] += (to[k] - J[k]) * ease; const k = o.k, sit = J.sit;
      R.compose(v.set(o.pos.x, o.pos.y - 0.3 * sit * k, o.pos.z), q.setFromEuler(e.set(0, o.yaw + s1 * 0.03, 0)), S.set(k, k, k)); const P = this.p, i = o.i, br = s1 * 0.006, hip = 0.86;
      qb.setFromEuler(e.set(J.lean, 0, 0)); m.compose(v.set(0, hip + br, 0), qb, one).premultiply(R); P.coat.setMatrixAt(i, m); P.badge.setMatrixAt(i, m);
      for (let s = 0; s < 2; s++) {
        const sx = s ? -1 : 1, lp = s ? J.rp : J.lp, lr = (s ? J.rr : J.lr) * sx, le = s ? J.re : J.le, a = i * 2 + s, sw = o.leg * sx;
        q.setFromEuler(e.set(-sw - sit * 1.45, 0, 0)); m.compose(v.set(0.088 * sx, hip, 0), q, S.set(1, 1 - 0.45 * sit, 1)).premultiply(R); P.leg.setMatrixAt(a, m); P.shoe.setMatrixAt(a, m);
        q.copy(qb).multiply(qa.setFromEuler(e.set(-lp, 0, lr, 'ZXY'))); v.set(0.212 * sx, 0.43, 0).applyQuaternion(qb); v.y += hip + br; m.compose(v, q, one).premultiply(R); P.arm.setMatrixAt(a, m); v.add(u.set(0, -0.26, 0).applyQuaternion(q)); q.multiply(qa.setFromEuler(e.set(-le, 0, 0, 'XYZ'))); m.compose(v, q, one).premultiply(R); P.fore.setMatrixAt(a, m); P.hand.setMatrixAt(a, m);
        if (!s) { const c = J.card; m.compose(v, q, S.set(c, c, c)).premultiply(R); P.card.setMatrixAt(i, m); }
      }
      v.set(0, 0.76, 0.01).applyQuaternion(qb); v.y += hip + br; q.setFromEuler(e.set(J.hp + J.lean, J.hy, 0, 'YXZ')); m.compose(v, q, one).premultiply(R); P.head.setMatrixAt(i, m); P.eyes.setMatrixAt(i, m); m.compose(v.set(v.x, v.y + 0.012, v.z), q, one).premultiply(R); P.hair.setMatrixAt(i, m);
      m.compose(v.set(o.pos.x, o.pos.y + 0.02, o.pos.z), q.identity(), one); P.shade.setMatrixAt(i, m);
    }
    for (const k in this.p) this.p[k].instanceMatrix.needsUpdate = true;
  }
}
const _r = new T.Matrix4(), _m = new T.Matrix4(), _q = new T.Quaternion(), qa = new T.Quaternion(), qb = new T.Quaternion(), _v = new T.Vector3(), u = new T.Vector3(), S = new T.Vector3(), one = new T.Vector3(1, 1, 1), e = new T.Euler();
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
