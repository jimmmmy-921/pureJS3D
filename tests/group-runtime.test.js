const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const host = vm.createContext({ console });
host.window = host;
vm.runInContext(fs.readFileSync(path.join(root, 'vendor/three-orbit-controls.min.js'), 'utf8'), host);
host.THREE = host.ThreeEditorVendor.THREE;
vm.runInContext(fs.readFileSync(path.join(root, 'group-runtime.js'), 'utf8'), host);
const { THREE, PureJS3DGroups: groups } = host;

test('runtime rejects incompatible v2 installations', () => {
  const legacy = { version: 2, setBoxFaceTexture() {} };
  const target = { THREE, PureJS3DGroups: legacy };
  assert.throws(() => host.installPureJS3DGroups(target), /不兼容/);
  assert.equal(target.PureJS3DGroups, legacy);
  assert.throws(() => host.installPureJS3DGroups({ THREE, PureJS3DGroups: { version: 4 } }), /不兼容/);
});

function fixture() {
  const outer = new THREE.Group();
  outer.userData.pureJS3DParameters = { id: 'outer', params: { width: { type: 'number', value: 2, min: 0 } } };
  const inner = new THREE.Group();
  inner.userData.pureJS3DParameters = { id: 'inner', params: { offset: { type: 'number', value: 3 } } };
  const part = new THREE.Group();
  part.userData.pureJS3DExpressions = { 'position.x': 'groups.outer.width + groups.inner.offset' };
  inner.add(part);
  outer.add(inner);
  return { outer, inner, part };
}

test('nested group expressions use both group parameters without replacing other edits', () => {
  const { outer, inner, part } = fixture();
  part.position.y = 7;
  groups.apply(outer);
  assert.equal(part.position.x, 5);
  groups.update(outer, outer, { width: 4 });
  assert.equal(part.position.x, 7);
  groups.update(outer, inner, { offset: -1 });
  assert.equal(part.position.x, 3);
  assert.equal(part.position.y, 7);
});

test('failed expressions or invalid parameters do not change params or any target', () => {
  const { outer, inner, part } = fixture();
  groups.apply(outer);
  const second = new THREE.Group();
  second.userData.pureJS3DExpressions = { 'position.y': 'groups.outer.width === 4 ? Infinity : 1' };
  inner.add(second);
  assert.throws(() => groups.update(outer, outer, { width: 4 }), /有限数字/);
  assert.equal(outer.userData.pureJS3DParameters.params.width.value, 2);
  assert.equal(part.position.x, 5);
  assert.equal(second.position.y, 0);
  assert.throws(() => groups.update(outer, outer, { width: -1 }), /数值无效/);
  assert.throws(() => groups.update(outer, outer, { missing: 1 }), /不存在/);
});

test('duplicate ancestor ids and unsupported expression properties fail explicitly', () => {
  const { outer, inner, part } = fixture();
  inner.userData.pureJS3DParameters.id = 'outer';
  assert.throws(() => groups.apply(outer), /重复/);
  inner.userData.pureJS3DParameters.id = 'inner';
  part.userData.pureJS3DExpressions = { 'geometry.width': 'groups.outer.width' };
  assert.throws(() => groups.apply(outer), /不支持/);
});

test('geometry paths lock only bound fields and commit with transforms atomically', () => {
  const { outer, inner, part } = fixture();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry());
  inner.add(mesh);
  mesh.userData.pureJS3DExpressions = {
    'geometry.width': 'groups.outer.width',
    'geometry.widthSegments': 'groups.inner.offset'
  };
  groups.apply(outer);
  assert.equal(groups.hasTransformExpressions(mesh), false);
  assert.equal(mesh.geometry.parameters.width, 2);
  assert.equal(mesh.geometry.parameters.widthSegments, 3);
  assert.throws(() => groups.changeGeometry(mesh, 'BoxGeometry', { width: 7 }), /不能直接修改/);
  groups.changeGeometry(mesh, 'BoxGeometry', { height: 5 });
  groups.update(outer, outer, { width: 4 });
  assert.equal(mesh.geometry.parameters.height, 5);
  assert.equal(mesh.geometry.parameters.width, 4);
  const previous = mesh.geometry;
  assert.throws(() => groups.update(outer, inner, { offset: 1.5 }), /widthSegments/);
  assert.equal(mesh.geometry, previous);
  assert.equal(part.position.x, 7);
  assert.equal(inner.userData.pureJS3DParameters.params.offset.value, 3);
  mesh.userData.pureJS3DExpressions = { 'geometry.radius': '1' };
  assert.throws(() => groups.apply(outer), /不支持/);
});

test('parameter and group identifiers do not collide with object prototypes', () => {
  const outer = new THREE.Group();
  outer.userData.pureJS3DParameters = JSON.parse(
    '{"id":"__proto__","params":{"__proto__":{"type":"number","value":2}}}'
  );
  const part = new THREE.Group();
  part.userData.pureJS3DExpressions = { 'position.x': 'groups.__proto__.__proto__' };
  outer.add(part);
  groups.apply(outer);
  assert.equal(part.position.x, 2);
});
