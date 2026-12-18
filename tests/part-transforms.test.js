const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const context = vm.createContext({ console });
context.window = context;
vm.runInContext(fs.readFileSync(path.join(root, 'vendor/three-orbit-controls.min.js'), 'utf8'), context);
context.THREE = context.ThreeEditorVendor.THREE;
const { THREE } = context;
vm.runInContext(fs.readFileSync(path.join(root, 'animation-runtime.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(root, 'group-runtime.js'), 'utf8'), context);
const { readOrigin, setModelOrigin, textureOwner, baseMaterial } = context.PureJS3DGroups;
Object.assign(context, { readOrigin, setModelOrigin, textureOwner, baseMaterial,
  hasTransformExpressions: context.PureJS3DGroups.hasTransformExpressions });
context.Models = {};
context.animationPreview = null;
context.previewMaterials = new WeakMap();

function loadFunction(name) {
  const start = html.search(new RegExp(`        (?:async )?function ${name}\\(`));
  assert.notEqual(start, -1, `${name} not found`);
  const end = html.indexOf('\n        }\n', start);
  assert.notEqual(end, -1, `${name} end not found`);
  vm.runInContext(html.slice(start, end + '\n        }'.length), context);
}

for (const name of [
  'exportRuntime', 'generateModelJS', 'serializeModelRoots', 'addModel', 'validateModel', 'loadModelRegistry',
  'createGeometry', 'isModelGroup', 'isModelPart', 'isSelectable',
  'previewMaterial', 'withPreviewMaterials', 'canEditBoxFaces'
]) loadFunction(name);

test('editor preview renders and picks back faces without changing source materials', () => {
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), material);
  const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 0, -2), new THREE.Vector3(0, 0, 1));
  mesh.updateMatrixWorld(true);
  assert.equal(raycaster.intersectObject(mesh).length, 0);
  const result = context.withPreviewMaterials([mesh], () => {
    assert.equal(mesh.material.side, THREE.DoubleSide);
    assert.ok(raycaster.intersectObject(mesh).length > 0);
    const shader = { fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' };
    mesh.material.onBeforeCompile(shader, {});
    assert.match(shader.fragmentShader, /!gl_FrontFacing.*\.rgb \*= 0\.5/);
    return mesh.material;
  });
  assert.equal(mesh.material, material);
  assert.equal(material.side, THREE.FrontSide);
  material.color.set(0xff0000);
  context.withPreviewMaterials([mesh], () => {
    assert.equal(mesh.material, result);
    assert.equal(mesh.material.color.getHex(), 0xff0000);
  });
  assert.throws(() => context.withPreviewMaterials([mesh], () => { throw new Error('test'); }), /test/);
  assert.equal(mesh.material, material);
  let disposed = false;
  result.addEventListener('dispose', () => { disposed = true; });
  material.dispose();
  assert.equal(disposed, true);
});

test('script registration rejects templates and old entry points without replacing the registry', async () => {
  context.Blob = Blob;
  context.loadScript = async blob => vm.runInContext(await blob.text(), context);
  const source = fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8');
  assert.equal(await context.loadModelRegistry(source), 'createParameterGroups');
  const registry = context.Models;
  for (const script of [
    'window.Models.createExample = () => new THREE.Group(); window.Models.exampleTemplate = "return null";',
    'window.Models.createScene = () => new THREE.Group();',
    'window.Elements = { createExample() {} };'
  ]) {
    await assert.rejects(context.loadModelRegistry(script), /声明式模型/);
    assert.equal(context.Models, registry);
  }
  delete context.Elements;
});

test('import rejects unmarked factory results and embedded legacy model records', () => {
  context.captureHistory = () => ({});
  context.Models.createOld = () => new THREE.Group();
  assert.throws(() => context.addModel('createOld'), /声明式/);
  context.Models.createOld = () => {
    const group = new THREE.Group();
    group.userData.pureJS3DGroup = 1;
    const shape = context.createGeometry('BoxGeometry');
    shape.userData.pureJS3DModel = {};
    group.add(shape);
    return group;
  };
  assert.throws(() => context.addModel('createOld'), /旧模型/);
  delete context.Models.createOld;
});

test('added geometries are independently selectable mesh leaves across snapshots and export', () => {
  const { primitives, changeGeometry, geometryInfo } = context.PureJS3DGroups;
  for (const type of Object.keys(primitives)) {
    const object3D = context.createGeometry(type);
    assert.equal(object3D.geometry.type, type);
    assert.notEqual(object3D.geometry, context.createGeometry(type).geometry);
    const key = Object.keys(object3D.geometry.parameters)[0];
    changeGeometry(object3D, type, { [key]: 0.75 });
    const snapshot = context.serializeModelRoots([object3D], true)[0];
    vm.runInContext(context.generateModelJS(object3D), context);
    for (const shape of [object3D, new THREE.ObjectLoader().parse(snapshot),
      context.Models.createModelGroup()]) {
      assert.ok(shape.isMesh);
      assert.equal(shape.children.length, 0);
      assert.equal(context.isSelectable(shape), true);
      assert.equal(context.isModelPart(shape), false);
      assert.equal(shape.geometry.type, type);
      assert.equal(geometryInfo(shape.geometry).parameters[key], 0.75);
      changeGeometry(shape, type, { [key]: 0.8 });
      assert.equal(shape.geometry.parameters[key], 0.8);
    }
  }
  assert.throws(() => context.createGeometry('unknown'), /不支持/);
});

test('geometry edits preserve the pivot and leave shared geometry and invalid edits untouched', () => {
  const { changeGeometry } = context.PureJS3DGroups;
  const mesh = context.createGeometry('BoxGeometry');
  const original = mesh.geometry;
  setModelOrigin(mesh, new THREE.Vector3(1, 0, 0));
  changeGeometry(mesh, 'BoxGeometry', { width: 4, widthSegments: 3 });
  mesh.geometry.computeBoundingBox();
  assert.equal(mesh.geometry.boundingBox.min.x, -3);
  assert.equal(mesh.geometry.boundingBox.max.x, 1);
  assert.equal(original.parameters.width, 1);
  const updated = mesh.geometry;
  assert.throws(() => changeGeometry(mesh, 'BoxGeometry', { widthSegments: 1.5 }), /无效/);
  assert.equal(mesh.geometry, updated);
  const [snapshot] = context.serializeModelRoots([mesh], true);
  const restored = context.PureJS3DGroups.createModel(snapshot);
  restored.geometry.computeBoundingBox();
  assert.equal(restored.geometry.boundingBox.min.x, -3);
  changeGeometry(restored, 'BoxGeometry', { width: 6 });
  restored.geometry.computeBoundingBox();
  assert.equal(restored.geometry.boundingBox.min.x, -4);
});

test('session declarations retain edits, draw ranges and animation when parameters change', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const group = context.Models.createParameterGroups();
  const box = group.children[0];
  box.position.y = 3;
  context.PureJS3DGroups.changeGeometry(box, 'BoxGeometry', { widthSegments: 4 });
  box.geometry.setDrawRange(3, 6);
  box.userData.pureJS3DAnimations = [partAnimation()];
  const [model] = context.serializeModelRoots([group], true);
  const restored = context.PureJS3DGroups.createModel(JSON.parse(JSON.stringify(model)));
  context.PureJS3DGroups.update(restored, restored, { width: 6, size: 2 });
  const part = restored.children[0];
  assert.equal(part.position.x, -3);
  assert.equal(part.position.y, 3);
  assert.equal(part.geometry.parameters.widthSegments, 4);
  assert.equal(part.geometry.parameters.width, 2);
  assert.equal(restored.children[1].children[0].geometry.parameters.radius, 1);
  assert.equal(part.geometry.drawRange.start, 3);
  assert.equal(part.geometry.drawRange.count, 6);
  assert.equal(part.userData.pureJS3DAnimations[0].name, 'part move');
});

test('group export excludes selected root transform and preserves descendant transforms', () => {
  const group = new THREE.Group();
  group.userData.pureJS3DGroup = 1;
  group.position.set(3, -2, 5);
  group.rotation.set(0.3, 0.6, -0.5);
  group.scale.set(2, 3, 4);
  const child = new THREE.Group();
  child.userData.pureJS3DGroup = 1;
  child.position.set(1, 2, 3);
  child.rotation.y = 0.4;
  child.scale.set(1.5, 0.5, 2);
  group.add(child);
  group.updateMatrixWorld(true);
  const original = group.matrix.clone();
  const childMatrix = child.matrix.clone();
  vm.runInContext(context.generateModelJS(group), context);
  const restored = context.Models.createModelGroup();
  assert.ok(restored.matrix.equals(new THREE.Matrix4()));
  assert.ok(restored.children[0].matrix.equals(childMatrix));
  assert.ok(group.matrix.equals(original));
});

test('parameter group export retains inner parameters and rejects missing outer scope', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const outer = context.Models.createParameterGroups();
  context.PureJS3DGroups.apply(outer);
  const inner = outer.children[1];
  context.PureJS3DGroups.update(outer, inner, { offset: 1 });
  vm.runInContext(context.generateModelJS(outer), context);
  const restored = context.Models.createModelGroup();
  assert.equal(restored.children[1].children[0].position.x, 2);
  context.PureJS3DGroups.update(restored, restored, { width: 4 });
  assert.equal(restored.children[1].children[0].position.x, 3);
  assert.throws(() => context.generateModelJS(inner), /无法导出组参数/);
});

test('group export exposes a readable nested declaration and keeps resource isolation', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const outer = context.Models.createParameterGroups();
  outer.userData.extra = JSON.parse('{"__proto__":{"value":7}}');
  context.PureJS3DGroups.apply(outer);
  const source = context.generateModelJS(outer);
  assert.match(source, /const model = \{\n/);
  assert.ok(source.indexOf('"children": [') < source.indexOf('"geometries": ['));
  assert.match(source, /\["__proto__"\]: \{/);
  vm.runInContext(source, context);
  const first = context.Models.createModelGroup();
  const second = context.Models.createModelGroup();
  assert.equal(first.children[1].children[0].name, '球体');
  assert.equal(first.userData.extra.__proto__.value, 7);
  assert.equal(Object.hasOwn(first.userData.extra, '__proto__'), true);
  assert.notEqual(first.children[0].geometry, second.children[0].geometry);
  assert.notEqual(first.children[0].geometry.uuid, second.children[0].geometry.uuid);
  assert.equal(first.children[0].material.color.getHexString(), '3b82f6');
  const edited = source.replace('"value": 2,', '"value": 4,');
  assert.notEqual(edited, source);
  vm.runInContext(edited, context);
  const changed = context.Models.createModelGroup();
  assert.equal(changed.children[0].position.x, -2);
  assert.equal(changed.children[1].children[0].position.x, 2.5);
});

test('declarative example creates independent objects with the shared runtime', () => {
  const host = vm.createContext({ THREE, console });
  host.window = host;
  vm.runInContext(fs.readFileSync(path.join(root, 'group-runtime.js'), 'utf8'), host);
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), host);
  const first = host.Models.createParameterGroups();
  const second = host.Models.createParameterGroups();
  assert.equal(first.children[0].geometry.type, 'BoxGeometry');
  assert.equal(first.children[1].children[0].geometry.parameters.radius, 0.5);
  assert.equal(first.userData.pureJS3DParameters.params.width.value, 2);
  assert.equal(first.children.length, 2);
  assert.notEqual(first.uuid, second.uuid);
  assert.notEqual(first.children[0].geometry.uuid, second.children[0].geometry.uuid);
  first.userData.pureJS3DParameters.params.width.value = 3;
  assert.equal(second.userData.pureJS3DParameters.params.width.value, 2);
});

test('BufferGeometry teapot is an independent exportable model', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/teapot.js'), 'utf8'), context);
  const first = context.Models.createTeapot();
  const second = context.Models.createTeapot();
  assert.equal(first.name, 'BufferGeometry 茶壶');
  assert.deepEqual(Array.from(first.children, (part) => part.name), [
    '壶身', '壶盖', '壶钮', '壶底饰圈', '壶嘴', '壶把'
  ]);
  for (const part of first.children) {
    assert.equal(part.geometry.isBufferGeometry, true);
    assert.ok(part.geometry.getAttribute('position').count > 0);
    assert.ok(part.geometry.getAttribute('normal').count > 0);
    assert.ok(part.geometry.index.count > 0);
  }
  assert.notEqual(first.children[0].geometry, second.children[0].geometry);
  assert.notEqual(first.children[0].geometry.uuid, second.children[0].geometry.uuid);

  vm.runInContext(context.generateModelJS(first), context);
  const restored = context.Models.createModelGroup();
  assert.equal(restored.children.length, 6);
  for (const [index, part] of restored.children.entries()) {
    const original = first.children[index].geometry;
    for (const key of ['position', 'normal', 'uv']) {
      assert.deepEqual(part.geometry.attributes[key].array, original.attributes[key].array);
    }
    assert.deepEqual(part.geometry.index.array, original.index.array);
  }
});

test('declared shape export excludes its transform and ancestor bindings', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const outer = context.Models.createParameterGroups();
  context.PureJS3DGroups.apply(outer);
  const shape = outer.children[1].children[0];
  shape.position.y = 3;
  shape.userData.pureJS3DAnimations = [partAnimation()];
  vm.runInContext(context.generateModelJS(shape), context);
  const restored = context.Models.createModelGroup();
  assert.equal(restored.isMesh, true);
  assert.deepEqual(Array.from(restored.position.toArray()), [0, 0, 0]);
  assert.equal(restored.userData.pureJS3DExpressions, undefined);
  assert.equal(restored.userData.pureJS3DAnimations[0].name, 'part move');
  const player = context.PureJS3DAnimations.createPlayer(restored);
  player.play('part move', 'once');
  player.update(1);
  assert.equal(restored.position.x, 1);
  player.stop();
  assert.equal(restored.position.x, 0);
  assert.equal(shape.position.y, 3);
});

function partAnimation() {
  return {
    name: 'part move',
    keyframes: [
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      { time: 1, position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
    ]
  };
}

test('texture inheritance isolates shared materials and restores the closest remaining source', (t) => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
  const { setTexture } = context.PureJS3DGroups;
  const outer = new THREE.Group();
  const inner = new THREE.Group();
  const base = new THREE.MeshStandardMaterial({ color: 0x123456 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(), base);
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(), [base, base]);
  outer.add(box, inner);
  inner.add(sphere);
  const red = 'data:image/png;base64,AAAA';
  const green = 'data:image/png;base64,BBBB';
  setTexture(outer, red);
  assert.equal(box.material.map, sphere.material[0].map);
  assert.equal(box.material.color.getHex(), 0xffffff);
  assert.equal(box.material.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(base.map, null);
  setTexture(sphere, green);
  setTexture(outer, null);
  assert.equal(box.material, base);
  assert.equal(sphere.material[1].map.image.src, green);
  setTexture(inner, red);
  assert.equal(sphere.material[0].map.image.src, green);
  setTexture(sphere, null);
  assert.equal(sphere.material[0].map.image.src, red);
  assert.throws(() => setTexture(inner, 'broken'), /Base64/);
  assert.equal(textureOwner(sphere).userData.pureJS3DTexture, red);
  setTexture(inner, null);
  assert.equal(sphere.material[0], base);
  assert.equal(base.color.getHex(), 0x123456);
});

test('standalone Box face textures override and restore individual inherited faces', (t) => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
  const { setTexture, setBoxFaceTexture } = context.PureJS3DGroups;
  const box = context.createGeometry('BoxGeometry');
  const base = box.material;
  const group = new THREE.Group();
  group.userData.pureJS3DGroup = 1;
  group.add(box);
  const inherited = 'data:image/png;base64,AAAA';
  const first = 'data:image/png;base64,BBBB';
  const second = 'data:image/png;base64,CCCC';
  setTexture(group, inherited);
  setBoxFaceTexture(box, 0, first);
  setBoxFaceTexture(box, 5, second);
  assert.equal(box.material.length, 6);
  assert.equal(box.material[0].map.image.src, first);
  assert.equal(box.material[1].map.image.src, inherited);
  assert.equal(box.material[5].map.image.src, second);
  vm.runInContext(context.generateModelJS(group), context);
  const restored = context.Models.createModelGroup().children[0];
  assert.equal(restored.material[0].map.image.src, first);
  assert.equal(restored.material[1].map.image.src, inherited);
  assert.equal(restored.material[5].map.image.src, second);
  assert.throws(() => setBoxFaceTexture(box, 1, 'bad'), /六面贴图数据无效/);
  assert.equal(box.material[1].map.image.src, inherited);
  assert.throws(() => setBoxFaceTexture(context.createGeometry('SphereGeometry'), 0, first), /无效/);
  setBoxFaceTexture(box, 0, null);
  assert.equal(box.material[0].map.image.src, inherited);
  setBoxFaceTexture(box, 5, null);
  assert.equal(box.material.map.image.src, inherited);
  setTexture(group, null);
  assert.equal(box.material, base);
});

test('sparse Box face texture data is rejected', () => {
  const box = context.createGeometry('BoxGeometry');
  box.userData.pureJS3DBoxFaceTextures = Array(6);
  assert.throws(() => context.PureJS3DGroups.applyTextures(box), /六面贴图数据无效/);
});

test('model group Box faces survive parameter changes, session restore and both exports', (t) => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
  const { setTexture, setBoxFaceTexture, createModel, update } = context.PureJS3DGroups;
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const group = context.Models.createParameterGroups();
  const box = group.children[0];
  const inherited = 'data:image/png;base64,AAAA';
  const face = 'data:image/png;base64,BBBB';
  assert.equal(box.userData.pureJS3DStandaloneBox, undefined);
  assert.equal(context.canEditBoxFaces(box), true);
  assert.equal(context.canEditBoxFaces(group.children[1].children[0]), false);
  setTexture(group, inherited);
  setBoxFaceTexture(box, 0, face);
  update(group, group, { size: 2 });
  assert.equal(box.geometry.parameters.width, 2);
  assert.equal(box.material[0].map.image.src, face);
  assert.equal(box.material[1].map.image.src, inherited);
  const [snapshot] = context.serializeModelRoots([group], true);
  const restoredGroups = [createModel(snapshot)];
  for (const version of ['standard', 'standalone']) {
    vm.runInContext(context.generateModelJS(group, version), context);
    restoredGroups.push(context.Models.createModelGroup());
  }
  for (const restored of restoredGroups) {
    const restoredBox = restored.children[0];
    assert.equal(restoredBox.material[0].map.image.src, face);
    assert.equal(restoredBox.material[1].map.image.src, inherited);
    setBoxFaceTexture(restoredBox, 0, null);
    assert.equal(Array.isArray(restoredBox.material), false);
    assert.equal(restoredBox.material.map.image.src, inherited);
  }
});

test('group Box with six original materials preserves each material after removing face textures', (t) => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
  const { setTexture, setBoxFaceTexture, createModel } = context.PureJS3DGroups;
  const materials = Array.from({ length: 6 }, (_, index) =>
    new THREE.MeshStandardMaterial({ color: index + 1 }));
  const box = new THREE.Mesh(new THREE.BoxGeometry(), materials);
  box.userData.pureJS3DShape = 1;
  const group = new THREE.Group();
  group.userData.pureJS3DGroup = 1;
  group.add(box);
  setTexture(group, 'data:image/png;base64,AAAA');
  setBoxFaceTexture(box, 4, 'data:image/png;base64,BBBB');
  const [snapshot] = context.serializeModelRoots([group], true);
  const restored = createModel(snapshot).children[0];
  setBoxFaceTexture(restored, 4, null);
  assert.equal(restored.material.length, 6);
  assert.deepEqual(Array.from(restored.material, material => baseMaterial(material).color.getHex()),
    [1, 2, 3, 4, 5, 6]);
  setBoxFaceTexture(box, 4, null);
  assert.equal(box.material.length, 6);
  assert.deepEqual(Array.from(box.material, baseMaterial), materials);
  setTexture(group, null);
  assert.deepEqual(Array.from(box.material), materials);
});

test('all six Box faces can have independent textures while the whole-box texture changes', (t) => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
  const { setTexture, setBoxFaceTexture } = context.PureJS3DGroups;
  const box = context.createGeometry('BoxGeometry');
  const faces = ['AAAA', 'BBBB', 'CCCC', 'DDDD', 'EEEE', 'FFFF']
    .map(value => `data:image/png;base64,${value}`);
  faces.forEach((url, index) => setBoxFaceTexture(box, index, url));
  setTexture(box, 'data:image/png;base64,GGGG');
  assert.deepEqual(Array.from(box.material, material => material.map.image.src), faces);
  setBoxFaceTexture(box, 2, null);
  assert.equal(box.material[2].map.image.src, 'data:image/png;base64,GGGG');
  assert.equal(box.material[3].map.image.src, faces[3]);
});

for (const version of ['standard', 'standalone']) {
  test(`${version} Box face textures survive snapshot, export and geometry edits`, (t) => {
    t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
    const { setTexture, setBoxFaceTexture, changeGeometry, createModel } = context.PureJS3DGroups;
    const box = context.createGeometry('BoxGeometry');
    const fallback = 'data:image/png;base64,AAAA';
    const front = 'data:image/png;base64,BBBB';
    setTexture(box, fallback);
    setBoxFaceTexture(box, 4, front);
    changeGeometry(box, 'BoxGeometry', { width: 3 });
    const [snapshot] = context.serializeModelRoots([box], true);
    const session = createModel(snapshot);
    assert.equal(session.material[4].map.image.src, front);
    assert.equal(session.material[0].map.image.src, fallback);
    vm.runInContext(context.generateModelJS(box, version), context);
    const restored = context.Models.createModelGroup();
    assert.equal(restored.geometry.parameters.width, 3);
    assert.equal(restored.material[4].map.image.src, front);
    assert.equal(restored.material[0].map.image.src, fallback);
    setBoxFaceTexture(restored, 4, null);
    assert.equal(restored.material.map.image.src, fallback);
  });
}

for (const version of ['standard', 'standalone']) {
  test(`${version} embeds textures, supports overrides and freezes inherited shape maps`, (t) => {
    t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
    const { setTexture } = context.PureJS3DGroups;
    const first = 'data:image/png;base64,AAAA';
    const second = 'data:image/png;base64,BBBB';
    const third = 'data:image/png;base64,CCCC';
    vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
    const group = context.Models.createParameterGroups();
    setTexture(group, first);
    setTexture(group.children[0], second);
    const inherited = group.children[1].children[0];
    const before = inherited.material;
    const source = context.generateModelJS(group, version);
    assert.equal(source.split(first).length, 2);
    vm.runInContext(source, context);
    const create = context.Models.createModelGroup;
    const part = obj => obj.children[1].children[0];
    assert.equal(part(create()).material.map.image.src, first);
    const changed = create({ texture: third });
    assert.equal(part(changed).material.map.image.src, third);
    assert.equal(changed.children[0].material.map.image.src, second);
    assert.equal(part(create({ texture: null })).material.map, null);
    assert.equal(inherited.material, before);
    vm.runInContext(context.generateModelJS(inherited, version), context);
    assert.equal(context.Models.createModelGroup().material.map.image.src, first);
  });

  test(`${version} exports run with the advertised dependencies for groups and shapes`, () => {
    vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
    const group = context.Models.createParameterGroups();
    const shape = group.children[1].children[0];
    shape.userData.pureJS3DAnimations = [partAnimation()];
    for (const [kind, source] of [
      ['group', context.generateModelJS(group, version)],
      ['shape', context.generateModelJS(shape, version)]
    ]) {
      const host = vm.createContext({ THREE, console });
      host.window = host;
      if (version === 'standard') {
        assert.doesNotMatch(source, /installPureJS3D|new THREE.ObjectLoader/);
        assert.throws(() => vm.runInContext(source, host), /标准版模型需要/);
        for (const file of ['animation-runtime.js', 'group-runtime.js']) {
          vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), host);
        }
      }
      vm.runInContext(source, host);
      let target = host.Models.createModelGroup();
      if (kind === 'group') {
        host.PureJS3DGroups.update(target, target, { width: 4, size: 3 });
        target = target.children[1].children[0];
        assert.equal(target.position.x, 2.5);
        assert.equal(target.geometry.parameters.radius, 1.5);
      }
      const x = target.position.x;
      const player = host.PureJS3DAnimations.createPlayer(target);
      player.play('part move');
      player.update(1);
      assert.equal(target.position.x, x + 1);
      player.stop();
      assert.equal(target.position.x, x);
    }
  });
}

test('parameterized animations on parts survive export and parameter updates', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const instance = context.Models.createParameterGroups();
  instance.children[0].userData.pureJS3DAnimations = [{
    name: 'spin', type: 'parametric', targets: { self: [] },
    params: { speed: { type: 'number', value: 90 } },
    source: 'return { self: { rotation: [0, 0, elapsed * p.speed] } };'
  }];
  vm.runInContext(context.generateModelJS(instance), context);
  const restored = context.Models.createModelGroup();
  context.PureJS3DGroups.update(restored, restored, { width: 4 });
  const part = restored.children[0];
  const player = context.PureJS3DAnimations.createPlayer(part);
  player.play('spin', 'once');
  player.update(1);
  assert.ok(Math.abs(part.rotation.z - Math.PI / 2) < 1e-10);
  player.stop();
  assert.ok(Math.abs(part.rotation.z) < 1e-10);
});

test('model transform inputs commit degrees and preserve focused drafts', () => {
  const object = new THREE.Group();
  const listeners = {};
  const input = {
    dataset: { transformValue: 'rotation.y' }, value: '45', valueAsNumber: 45,
    disabled: false, validity: { valid: true },
    addEventListener(name, handler) { listeners[name] = handler; }
  };
  let history = 0;
  const sandbox = vm.createContext({
    THREE, selectedObject: object, transformValues: [input], document: { activeElement: input },
    animationPreview: null, stopAnimationPreview() {}, captureHistory: () => ({}),
    updateOrbitCenter() {}, recordHistory() { history++; }, isModelPart: () => false,
    console, window: { alert() {} }
  });
  const start = html.indexOf('        function updateBasicInfo(');
  const end = html.indexOf('        function selectTab(', start);
  assert.ok(start !== -1 && end !== -1);
  vm.runInContext(html.slice(start, end), sandbox);
  sandbox.updateBasicInfo();
  assert.equal(input.value, '45');
  listeners.change();
  assert.ok(Math.abs(object.rotation.y - Math.PI / 4) < 1e-12);
  assert.equal(history, 1);
  assert.equal(input.value, '45');
  listeners.change();
  assert.equal(history, 1);
});

test('invalid model transform input reports an error without changing the model', () => {
  const object = new THREE.Group();
  object.position.x = 2;
  const listeners = {};
  const input = {
    dataset: { transformValue: 'position.x' }, value: '', valueAsNumber: NaN,
    disabled: false, validity: { valid: false },
    addEventListener(name, handler) { listeners[name] = handler; }
  };
  let alert;
  const sandbox = vm.createContext({
    THREE, selectedObject: object, transformValues: [input], document: { activeElement: input },
    console: { error() {} }, window: { alert(message) { alert = message; } }
  });
  const start = html.indexOf('        function updateBasicInfo(');
  const end = html.indexOf('        function selectTab(', start);
  vm.runInContext(html.slice(start, end), sandbox);
  listeners.change();
  assert.equal(object.position.x, 2);
  assert.equal(input.value, '2');
  assert.match(alert, /变换必须是有限数字/);
});
