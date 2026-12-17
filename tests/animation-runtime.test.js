const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const context = vm.createContext({ console });
context.window = context;
vm.runInContext(fs.readFileSync(path.join(root, 'vendor/three-orbit-controls.min.js'), 'utf8'), context);
context.THREE = context.ThreeEditorVendor.THREE;
vm.runInContext(fs.readFileSync(path.join(root, 'animation-runtime.js'), 'utf8'), context);

const { THREE, PureJS3DAnimations: animations } = context;
const frame = (time, x, rotation = 0, scale = 1) => ({
  time, position: [x, 0, 0], rotation: [0, rotation, 0], scale: [scale, 1, 1]
});
const clip = (name, loop) => ({ name, loop, keyframes: [frame(0, 0), frame(1, 10, 360, 2)] });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('relative keyframes interpolate, repeat and restore the original transform', () => {
  const object = new THREE.Group();
  object.position.set(5, 2, 0);
  object.rotation.x = Math.PI / 3;
  object.scale.set(2, 3, 4);
  const original = object.quaternion.clone();
  object.userData.pureJS3DAnimations = [clip('repeat', 'repeat')];
  const player = animations.createPlayer(object);
  assert.equal(animations.createPlayer(object), player);
  player.play('repeat');
  player.update(0.5);
  close(object.position.x, 10);
  close(object.position.y, 2);
  close(object.scale.x, 3);
  const expected = original.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)));
  close(object.quaternion.angleTo(expected), 0);
  player.update(1);
  close(object.position.x, 10);
  player.stop();
  close(object.position.x, 5);
  close(object.scale.x, 2);
  close(object.quaternion.angleTo(original), 0);
});

test('ping-pong reverses, once holds its endpoint, switching restores the baseline', () => {
  const object = new THREE.Group();
  object.position.x = 7;
  object.userData.pureJS3DAnimations = [clip('back', 'pingpong'), clip('once', 'once')];
  const player = animations.createPlayer(object);
  player.play('back');
  player.update(1.25);
  close(object.position.x, 14.5);
  player.play('once');
  close(object.position.x, 7);
  player.update(3);
  close(object.position.x, 17);
  player.update(3);
  close(object.position.x, 17);
  player.stop();
  close(object.position.x, 7);
});

test('multiple keyframes interpolate within the correct interval', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [{
    name: 'path', loop: 'once', keyframes: [frame(0, 0), frame(1, 10), frame(3, -10)]
  }];
  const player = animations.createPlayer(object);
  player.play('path');
  player.update(2);
  close(object.position.x, 0);
  player.update(1);
  close(object.position.x, -10);
  player.stop();
});

test('playback mode is selected at play time; legacy defaults remain supported', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [
    { name: 'new', keyframes: [frame(0, 0), frame(1, 10)] },
    clip('legacy', 'repeat')
  ];
  const player = animations.createPlayer(object);
  player.play('new');
  player.update(1.5);
  close(object.position.x, 10);
  player.play('new', 'repeat');
  player.update(1.5);
  close(object.position.x, 5);
  player.play('new', 'pingpong');
  player.update(1.5);
  close(object.position.x, 5);
  player.play('legacy');
  player.update(1.5);
  close(object.position.x, 5);
  player.play('legacy', 'once');
  player.update(1.5);
  close(object.position.x, 10);
  assert.throws(() => player.play('new', 'unknown'), /不支持/);
  close(object.position.x, 10);
  player.stop();
});

test('accumulating playback continues position, rotation and scale across cycles', () => {
  const object = new THREE.Group();
  object.position.x = 10;
  const first = { time: 0, position: [2, 0, 0], rotation: [0, 30, 0], scale: [2, 1, 1] };
  const last = { time: 1, position: [3, 0, 0], rotation: [90, 0, 0], scale: [4, 1, 1] };
  object.userData.pureJS3DAnimations = [{ name: 'move', keyframes: [first, last] }];
  const player = animations.createPlayer(object);
  player.play('move', 'accumulate');
  close(object.position.x, 12);
  close(object.scale.x, 2);
  player.update(1);
  close(object.position.x, 13);
  close(object.scale.x, 4);
  player.update(1);
  close(object.position.x, 14);
  close(object.scale.x, 8);
  const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 6, 0));
  const q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  const delta = q0.clone().invert().multiply(q1);
  const expected = q0.clone().multiply(delta).multiply(delta);
  assert.ok(object.quaternion.angleTo(expected) < 1e-7);
  player.update(2.5);
  close(object.position.x, 16.5);
  close(object.scale.x, 48);
  player.stop();
  close(object.position.x, 10);
  close(object.scale.x, 1);
});

test('accumulation checks invalid scale and handles multiple crossed cycles', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [{
    name: 'path', keyframes: [frame(0, 0), frame(1, 1)]
  }];
  const player = animations.createPlayer(object);
  player.play('path', 'accumulate');
  player.update(0.75);
  player.update(2.5);
  close(object.position.x, 3.25);
  player.stop();
  object.userData.pureJS3DAnimations[0].keyframes[0].scale[0] = 0;
  assert.throws(() => player.play('path', 'accumulate'), /首帧缩放/);
  player.play('path', 'repeat');
  player.stop();
});

test('parameterized animations update named parts live and restore all targets', () => {
  const object = new THREE.Group();
  const arm = new THREE.Group();
  arm.name = 'arm';
  arm.position.x = 2;
  const tip = new THREE.Group();
  tip.name = 'tip';
  tip.position.y = 3;
  arm.add(tip);
  object.add(arm);
  object.userData.pureJS3DAnimations = [{
    name: 'motion', type: 'parametric',
    params: {
      speed: { type: 'number', value: 2, min: 0, max: 10 },
      enabled: { type: 'boolean', value: true }
    },
    targets: { arm: ['arm'], tip: ['arm', 'tip'] },
    source: 'if (!p.enabled) return; return {arm: {position: [elapsed * p.speed, 0, 0]}, tip: {rotation: [0, elapsed * 30, 0]}};'
  }, clip('manual', 'once')];
  const player = animations.createPlayer(object);
  player.play('motion');
  player.update(1);
  close(arm.position.x, 4);
  close(tip.position.y, 3);
  close(tip.rotation.y, Math.PI / 6);
  player.setParams({ speed: 3 });
  close(arm.position.x, 5);
  player.setParams({ enabled: false });
  player.update(1);
  close(arm.position.x, 5);
  player.setParams({ enabled: true });
  close(arm.position.x, 8);
  assert.throws(() => player.setParams({ speed: 11 }), /数值定义无效/);
  close(arm.position.x, 8);
  player.stop();
  close(arm.position.x, 2);
  close(tip.rotation.y, 0);
  player.play('manual');
  player.update(0.5);
  close(object.position.x, 5);
  player.stop();
  player.play('motion', 'once', { speed: 4 });
  player.update(1);
  close(arm.position.x, 6);
  assert.equal(object.userData.pureJS3DAnimations[0].params.speed.value, 2);
  player.stop();
});

test('finite and continuous parameterized animations follow the selected playback mode', () => {
  const object = new THREE.Group();
  object.position.x = 5;
  const animation = {
    name: 'motion', type: 'parametric', duration: 1,
    params: { speed: { type: 'number', value: 2 } }, targets: { root: [] },
    source: 'return {root: {position: [p.speed * elapsed, 0, 0]}};'
  };
  object.userData.pureJS3DAnimations = [animation];
  const player = animations.createPlayer(object);
  for (const [mode, expected] of [['once', 7], ['repeat', 5.5], ['pingpong', 5.5], ['accumulate', 9.5]]) {
    player.play('motion', mode);
    player.update(2.25);
    close(object.position.x, expected);
    player.stop();
  }
  delete animation.duration;
  assert.throws(() => player.play('motion', 'repeat'), /未设置周期/);
  player.play('motion');
  player.update(3);
  close(object.position.x, 11);
  player.stop();
});

test('parameterized accumulation composes rotation and scale from cycle endpoints', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [{
    name: 'cycle', type: 'parametric', duration: 1, params: {}, targets: { root: [] },
    source: 'return {root: {rotation: [0, elapsed * 90, 0], scale: [1 + elapsed, 1, 1]}};'
  }];
  const player = animations.createPlayer(object);
  player.play('cycle', 'accumulate');
  player.update(2.5);
  close(object.scale.x, 6);
  const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 1.25, 0));
  assert.ok(object.quaternion.angleTo(expected) < 1e-7);
  player.stop();
  close(object.scale.x, 1);
});

test('invalid parameterized targets and results fail without partially moving parts', () => {
  const object = new THREE.Group();
  const part = new THREE.Group();
  part.name = 'part';
  object.add(part);
  const animation = {
    name: 'bad', type: 'parametric',
    params: { value: { type: 'number', value: 1 } }, targets: { a: [], b: ['part'] },
    source: 'return {a: {position: [p.value, 0, 0]}, b: {position: [elapsed ? NaN : 0, 0, 0]}};'
  };
  object.userData.pureJS3DAnimations = [animation];
  const player = animations.createPlayer(object);
  player.play('bad');
  close(object.position.x, 1);
  assert.throws(() => player.update(1), /有限数字/);
  close(object.position.x, 1);
  player.stop();
  close(object.position.x, 0);
  animation.targets.b = ['missing'];
  assert.throws(() => player.play('bad'), /不存在或不唯一/);
});

test('parameterized target paths support stable instance names and child indexes', () => {
  const object = new THREE.Group();
  for (const id of ['model-1', 'model-2']) {
    const child = new THREE.Group();
    child.name = `Example (${id})`;
    child.userData.instanceId = id;
    object.add(child);
  }
  const animation = {
    name: 'path', type: 'parametric', params: {},
    targets: { target: ['Example'] },
    source: 'return {target: {position: [elapsed, 0, 0]}};'
  };
  object.userData.pureJS3DAnimations = [animation];
  const player = animations.createPlayer(object);
  assert.throws(() => player.play('path'), /不唯一/);
  animation.targets.target = [1];
  player.play('path');
  player.update(2);
  close(object.children[0].position.x, 0);
  close(object.children[1].position.x, 2);
  player.stop();
  object.remove(object.children[0]);
  animation.targets.target = ['Example'];
  player.play('path');
  player.update(1);
  close(object.children[0].position.x, 1);
  player.stop();
});

test('parameter changes validate and fail atomically without replacing the active values', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [{
    name: 'motion', type: 'parametric', targets: { root: [] },
    params: { speed: { type: 'number', value: 1 } },
    source: 'if (p.speed > 2) throw new Error("bad speed"); return {root: {position: [elapsed * p.speed, 0, 0]}};'
  }];
  const player = animations.createPlayer(object);
  player.play('motion');
  player.update(1);
  assert.throws(() => player.setParams({ speed: 3 }), /bad speed/);
  close(object.position.x, 1);
  player.update(1);
  close(object.position.x, 2);
  player.stop();
  object.userData.pureJS3DAnimations[0].source = 'return Promise.resolve({});';
  assert.throws(() => player.play('motion'), /目标变换对象/);
});

test('new runtime upgrades legacy installers without replacing compatible players', () => {
  const old = { version: 1, playbackModesVersion: 1 };
  const host = vm.createContext({ THREE, PureJS3DAnimations: old });
  host.window = host;
  const source = fs.readFileSync(path.join(root, 'animation-runtime.js'), 'utf8');
  vm.runInContext(source, host);
  const upgraded = host.PureJS3DAnimations;
  assert.notEqual(upgraded, old);
  assert.equal(upgraded.playbackModesVersion, 1);
  assert.equal(upgraded.parametricVersion, 1);
  vm.runInContext(source, host);
  assert.equal(host.PureJS3DAnimations, upgraded);
});

test('non-auto-updated matrices are restored and unsupported shear is rejected', () => {
  const object = new THREE.Group();
  object.matrixAutoUpdate = false;
  object.matrix.makeTranslation(4, 0, 0);
  object.userData.pureJS3DAnimations = [clip('once', 'once')];
  const player = animations.createPlayer(object);
  player.play('once');
  player.update(0.5);
  close(object.matrix.elements[12], 9);
  player.stop();
  close(object.matrix.elements[12], 4);
  close(object.position.x, 0);
  object.matrix.makeShear(1, 0, 0, 0, 0, 0);
  assert.throws(() => player.play('once'), /无法分解/);
});

test('invalid animation data and playback requests fail explicitly', () => {
  const object = new THREE.Group();
  object.userData.pureJS3DAnimations = [clip('a', 'repeat')];
  assert.throws(() => animations.validate([clip('a', 'repeat'), clip('a', 'once')]), /动画名称/);
  assert.throws(() => animations.validate([{ ...clip('a', 'repeat'), keyframes: [frame(1, 0), frame(1, 2)] }]), /时间/);
  assert.throws(() => animations.validate([{ ...clip('a', 'repeat'), keyframes: [frame(0, NaN), frame(1, 2)] }]), /position/);
  const player = animations.createPlayer(object);
  assert.throws(() => player.play('missing'), /找不到/);
  player.play('a');
  assert.throws(() => player.update(-1), /时间增量/);
  player.stop();
});
