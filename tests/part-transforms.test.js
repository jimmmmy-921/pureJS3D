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
  'exportRuntime', 'packModel', 'generateModelJS', 'serializeModelRoots', 'addModel', 'validateModel', 'loadModelRegistry',
  'createGeometry', 'isModelGroup', 'isModelPart', 'isSelectable',
  'previewMaterial', 'withPreviewMaterials', 'canEditBoxFaces', 'setHierarchyExpanded', 'renderHierarchy'
]) loadFunction(name);

test('hierarchy branches collapse independently and retain state across rerenders', (t) => {
  class Element {
    constructor() {
      this.children = [];
      this.attributes = {};
      this.dataset = {};
      this.listeners = {};
      this.hidden = false;
    }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    click(event = {}) { this.listeners.click(event); }
  }
  const outer = new THREE.Group();
  const inner = new THREE.Group();
  outer.userData.pureJS3DGroup = inner.userData.pureJS3DGroup = 1;
  const box = context.createGeometry('BoxGeometry');
  inner.add(box);
  outer.add(inner);
  const selections = [];
  Object.assign(context, {
    document: { createElement: () => new Element() },
    modelRoots: [outer],
    selectedObjects: new Set([box]),
    hierarchyItems: new Element(),
    hierarchyRows: new Map(),
    hierarchyBranches: new Map(),
    collapsedHierarchy: new WeakSet(),
    selectObject: (...args) => selections.push(args)
  });
  t.after(() => {
    for (const key of ['document', 'modelRoots', 'selectedObjects', 'hierarchyItems',
      'hierarchyRows', 'hierarchyBranches', 'collapsedHierarchy', 'selectObject']) delete context[key];
  });
  context.renderHierarchy();
  assert.equal(context.hierarchyBranches.size, 2);
  let outerBranch = context.hierarchyBranches.get(outer);
  let innerBranch = context.hierarchyBranches.get(inner);
  innerBranch.toggle.click();
  outerBranch.toggle.click();
  assert.equal(outerBranch.children.hidden, true);
  assert.equal(innerBranch.children.hidden, true);
  assert.equal(outerBranch.toggle.attributes['aria-expanded'], 'false');
  assert.equal(selections.length, 0);
  assert.equal(context.selectedObjects.has(box), true);
  context.renderHierarchy();
  outerBranch = context.hierarchyBranches.get(outer);
  innerBranch = context.hierarchyBranches.get(inner);
  assert.equal(outerBranch.children.hidden, true);
  outerBranch.toggle.click();
  assert.equal(outerBranch.children.hidden, false);
  assert.equal(innerBranch.children.hidden, true);
  innerBranch.toggle.click();
  assert.equal(innerBranch.children.hidden, false);
  context.hierarchyRows.get(box).click({ shiftKey: true });
  assert.equal(selections[0][0], box);
  assert.equal(selections[0][1], true);
});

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
    assert.equal(snapshot.geometries.length, 0);
    assert.equal(snapshot.object.geometry.type, type);
    assert.equal(snapshot.object.geometry.uuid, undefined);
    for (const shape of [object3D, context.PureJS3DGroups.createModel(snapshot),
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
  assert.ok(source.indexOf('"geometries": [') < source.indexOf('"children": ['));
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

test('inline geometry and shared materials preserve local bindings through both exports', () => {
  function width(groups) { return groups.item.amount * 4; }
  function roughness(groups) { return groups.item.amount; }
  function shape(uuid, amount, tint) {
    return {
      uuid, type: 'Mesh', material: 'paint',
      geometry: { type: 'BoxGeometry', width: 1, height: 1, depth: 1, bindings: { width } },
      userData: {
        pureJS3DShape: 1,
        pureJS3DParameters: { id: 'item', params: {
          amount: { type: 'number', value: amount }, tint: { type: 'color', value: tint }
        } },
        pureJS3DExpressions: { 'position.x': width }
      }
    };
  }
  const model = {
    functions: { width, roughness },
    materials: [{ uuid: 'paint', type: 'MeshStandardMaterial',
      bindings: { color: 'groups.item.tint', roughness } }],
    geometries: [],
    object: { uuid: 'root', type: 'Group', userData: { pureJS3DGroup: 1 },
      children: [shape('left', 0.25, '#ff0000'), shape('right', 0.75, '#00ff00')] }
  };
  const { createModel, update } = context.PureJS3DGroups;
  const original = createModel(model);
  for (const version of ['standard', 'standalone']) {
    const source = context.generateModelJS(original, version);
    const capture = { PureJS3DGroups: { version: 4, textureBindingVersion: 1, createModel: data => data } };
    vm.runInNewContext(source, { window: capture });
    const declaration = capture.Models.createModelGroup();
    assert.deepEqual(Object.keys(declaration), ['functions', 'materials', 'geometries', 'object']);
    assert.equal(declaration.geometries.length, 0);
    assert.equal(typeof declaration.object.children[0].geometry.bindings.width, 'function');
    assert.equal(typeof declaration.materials[0].bindings.roughness, 'function');
    const instance = createModel(declaration);
    const [left, right] = instance.children;
    update(instance, left, { amount: 0.5, tint: '#112233' });
    assert.equal(left.material.color.getHexString(), '112233');
    assert.equal(left.material.roughness, 0.5);
    assert.equal(left.geometry.parameters.width, 2);
    assert.equal(left.position.x, 2);
    assert.equal(right.material.color.getHexString(), '00ff00');
    assert.equal(right.material.roughness, 0.75);
    assert.equal(right.geometry.parameters.width, 3);
    assert.throws(() => update(instance, left, { amount: 2, tint: '#000000' }), /roughness/);
    assert.equal(left.userData.pureJS3DParameters.params.amount.value, 0.5);
    assert.equal(left.material.color.getHexString(), '112233');
    vm.runInContext(context.generateModelJS(left, version), context);
    const single = context.Models.createModelGroup({ amount: 0.25 });
    assert.equal(single.position.x, 0);
    assert.equal(single.geometry.parameters.width, 1);
    assert.equal(single.material.roughness, 0.25);
  }
  assert.throws(() => createModel({ ...model, parameters: {} }), /顶层字段/);
  assert.throws(() => createModel({ ...model, textures: [] }), /顶层字段/);
  assert.throws(() => createModel({ ...model, geometries: [{ uuid: 'box', type: 'BoxGeometry' }] }), /Mesh.geometry/);
  const invalid = shape('invalid', 0.25, '#ff0000');
  invalid.geometry = { type: 'BufferGeometry', data: {} };
  assert.throws(() => createModel({ ...model, object: invalid }), /缓冲几何体 UUID/);
});

test('mixed trees keep shared vertex data in the table and per-mesh draw ranges inline', () => {
  const group = new THREE.Group();
  group.userData.pureJS3DGroup = 1;
  const box = context.createGeometry('BoxGeometry');
  box.geometry.setDrawRange(3, 6);
  const mesh = context.createGeometry('SphereGeometry');
  mesh.geometry = new THREE.BufferGeometry().copy(mesh.geometry);
  group.add(box, mesh, mesh.clone());
  const [snapshot] = context.serializeModelRoots([group], true);
  assert.equal(snapshot.geometries.length, 1);
  assert.equal(snapshot.geometries[0].type, 'BufferGeometry');
  assert.deepEqual(Array.from(snapshot.object.children[0].geometry.drawRange), [3, 6]);
  assert.equal(snapshot.object.children[1].geometry, snapshot.geometries[0].uuid);
  assert.equal(snapshot.object.children[2].geometry, snapshot.geometries[0].uuid);
  for (const version of ['standard', 'standalone']) {
    vm.runInContext(context.generateModelJS(group, version), context);
    const [simple, first, second] = context.Models.createModelGroup().children;
    assert.equal(simple.geometry.drawRange.start, 3);
    assert.equal(simple.geometry.drawRange.count, 6);
    assert.equal(first.geometry, second.geometry);
    assert.equal(first.geometry.attributes.position.count, mesh.geometry.attributes.position.count);
  }
});

test('canvas textures are read-only, inherited and overridden per instance without drawing replaced faces', (t) => {
  const labels = [];
  context.document = { createElement: () => ({ getContext: () => ({
    fillRect() {}, fillText(text, x, y) { labels.push([text, x, y]); }
  }) }) };
  t.after(() => { delete context.document; });
  vm.runInContext(fs.readFileSync(path.join(root, 'models/procedural-texture.js'), 'utf8'), context);
  const { createDevice } = context.Models;
  const { setTexture, setBoxFaceTexture, applyTextures, createModel } = context.PureJS3DGroups;
  const custom = new THREE.Texture();
  const device = createDevice({ textures: { label: custom } });
  const panel = device.children[0];
  assert.equal(panel.material[4].map, custom);
  assert.equal(panel.material[0].map, panel.material[1].map);
  assert.equal(panel.material[0].map.colorSpace, THREE.SRGBColorSpace);
  assert.deepEqual(labels, []);
  assert.throws(() => setTexture(device, null), /只读/);
  assert.throws(() => setTexture(panel, 'data:image/png;base64,AAAA'), /只读/);
  assert.throws(() => setBoxFaceTexture(panel, 4, null), /只读/);
  assert.throws(() => setBoxFaceTexture(panel, 0, 'data:image/png;base64,AAAA'), /只读/);
  applyTextures(device);
  assert.equal(panel.material[4].map, custom);
  const original = createDevice();
  assert.deepEqual(labels, [['设备 A01', 256, 128]]);
  assert.notEqual(original.children[0].material[0].map, panel.material[0].map);
  assert.throws(() => createDevice({ textures: { label: 'invalid' } }), /THREE.Texture/);
  assert.throws(() => createDevice({ textures: { typo: custom } }), /未找到/);
  const [snapshot] = context.serializeModelRoots([device], true);
  assert.equal(snapshot.images, undefined);
  assert.equal(snapshot.materials.length, 3);
  assert.equal(snapshot.materials.find(m => m.uuid === snapshot.object.material).map.name, 'grid');
  const front = snapshot.object.children[0].material[4];
  assert.equal(snapshot.materials.find(m => m.uuid === front).map.name, 'label');
  assert.equal(snapshot.object.children[0].userData.pureJS3DBoxFaceTextures, undefined);
  assert.equal(createModel(snapshot).children[0].material[4].map.isCanvasTexture, true);
  const bad = JSON.parse(JSON.stringify(snapshot));
  const grid = bad.materials.find(item => item.map?.name === 'grid').map;
  delete grid.draw;
  grid.source = 'throw new Error("bad grid")';
  assert.throws(() => createModel(bad), /grid.*bad grid/);
  grid.width = -1;
  assert.throws(() => createModel(bad), /尺寸/);
});

test('custom text redraws only the bound texture and failed updates keep the previous label', (t) => {
  const labels = [];
  context.document = { createElement: () => ({ getContext: () => ({
    fillRect() {}, fillText(text) {
      if (text === 'fail') throw new Error('drawing error');
      labels.push(text);
    }
  }) }) };
  t.after(() => { delete context.document; });
  vm.runInContext(fs.readFileSync(path.join(root, 'models/procedural-texture.js'), 'utf8'), context);
  const { createDevice } = context.Models;
  const { update, readParams, createModel } = context.PureJS3DGroups;
  const rootGroup = createDevice({ title: '设备 B02' });
  const box = rootGroup.children[0];
  const grid = box.material[0].map;
  const label = box.material[4].map;
  update(rootGroup, rootGroup, { title: '' });
  assert.equal(box.material[0].map, grid);
  assert.notEqual(box.material[4].map, label);
  const current = box.material[4].map;
  assert.throws(() => update(rootGroup, rootGroup, { title: 123 }), /字符串/);
  assert.throws(() => update(rootGroup, rootGroup, { title: 'fail' }), /drawing error/);
  assert.equal(readParams(rootGroup).title, '');
  assert.equal(box.material[4].map, current);
  const external = new THREE.Texture();
  const custom = createDevice({ textures: { label: external } });
  update(custom, custom, { title: '设备 C03' });
  assert.equal(custom.children[0].material[4].map, external);
  const [snapshot] = context.serializeModelRoots([custom], true);
  createModel(snapshot);
  createDevice();
  assert.deepEqual(labels, ['设备 B02', '', '设备 C03', '设备 A01']);
  snapshot.materials.find(item => item.map?.name === 'label').map.bindings.title = 'groups.missing.title';
  assert.throws(() => createModel(snapshot), /绑定/);
});

for (const version of ['standard', 'standalone']) {
  test(`${version} exports canvas programs instead of runtime maps, including inherited shape textures`, (t) => {
    const document = { createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }) };
    context.document = document;
    t.after(() => { delete context.document; });
    vm.runInContext(fs.readFileSync(path.join(root, 'models/procedural-texture.js'), 'utf8'), context);
    const custom = new THREE.Texture();
    const device = context.Models.createDevice({ title: '设备 D04', textures: { label: custom } });
    device.userData.pureJS3DAnimations = [];
    for (const node of [device, device.children[0]]) {
      const host = vm.createContext({ THREE, console, document });
      host.window = host;
      if (version === 'standard') {
        vm.runInContext(fs.readFileSync(path.join(root, 'group-runtime.js'), 'utf8'), host);
      }
      const source = context.generateModelJS(node, version);
      assert.throws(() => vm.runInNewContext(source, {
        window: { THREE, PureJS3DGroups: { version: 4 } }
      }), /标准版模型需要|不兼容的模型运行时/);
      assert.doesNotMatch(source, /installPureJS3DAnimations|PureJS3DAnimations|animation-runtime\.js/);
      assert.doesNotMatch(source, /"(metadata|matrix|layers|up|drawRanges|pureJS3DAnimations|pureJS3DBoxFaceSingleMaterial)":/);
      assert.match(source, /"material": \[/);
      assert.doesNotMatch(source, /"(pureJS3DTexture|pureJS3DBoxFaceTextures|textures|images)":/);
      assert.ok(!source.includes(custom.uuid));
      assert.equal(source.match(/const fillBackground =/g)?.length, 1);
      assert.match(source, /"draw": functions\["drawLabel"\]/);
      if (version === 'standard') {
        const previous = { PureJS3DGroups: { boxFaceVersion: 2 }, PureJS3DAnimations: { parametricVersion: 1 } };
        assert.throws(() => vm.runInNewContext(source, { window: previous }), /标准版模型需要/);
      }
      vm.runInContext(source, host);
      const create = host.Models.createModelGroup;
      const panel = obj => obj.isGroup ? obj.children[0] : obj;
      const restored = panel(create());
      assert.equal(host.PureJS3DAnimations, undefined);
      assert.equal(restored.material[0].map.isCanvasTexture, true);
      assert.equal(restored.material[4].map.image.width, 512);
      if (node.isGroup) {
        assert.equal(restored.userData.pureJS3DBoxFaceTextures[4].params.title, undefined);
        assert.equal(host.PureJS3DGroups.textureParamsAt(restored, restored.userData.pureJS3DBoxFaceTextures[4]).title, '设备 D04');
        const changed = create({ title: '新铭牌' });
        const changedPanel = panel(changed);
        assert.equal(host.PureJS3DGroups.textureParamsAt(changedPanel, changedPanel.userData.pureJS3DBoxFaceTextures[4]).title, '新铭牌');
      } else {
        assert.equal(restored.userData.pureJS3DBoxFaceTextures[4].params.title, '设备 D04');
        assert.equal(restored.userData.pureJS3DBoxFaceTextures[4].bindings, undefined);
      }
      assert.equal(panel(create({ textures: { label: custom } })).material[4].map, custom);
    }
  });
}

test('texture declarations keep defaults while shared and inherited bindings resolve at their owners', (t) => {
  const drawn = [];
  context.document = { createElement: () => ({ getContext: () => ({
    fillText(text) { drawn.push(text); }
  }) }) };
  t.after(() => { delete context.document; });
  const texture = (name, path) => ({
    type: 'canvas', name, params: { title: 'fallback', fixed: 'fixed' },
    bindings: { title: path }, source: 'ctx.fillText(p.title + ":" + p.fixed, 0, 0);'
  });
  const shape = (uuid, title) => ({
    uuid, type: 'Mesh', geometry: { type: 'BoxGeometry' }, material: 'paint',
    userData: { pureJS3DShape: 1, pureJS3DParameters: {
      id: 'item', params: { title: { type: 'string', value: title } }
    } }
  });
  const model = {
    functions: {}, geometries: [],
    materials: [
      { uuid: 'paint', type: 'MeshStandardMaterial', map: texture('local', 'groups.item.title') },
      { uuid: 'group', type: 'MeshStandardMaterial', map: texture('inherited', 'groups.root.title') },
      { uuid: 'plain', type: 'MeshStandardMaterial' }
    ],
    object: {
      uuid: 'root', type: 'Group', material: 'group', userData: {
        pureJS3DGroup: 1, pureJS3DParameters: { id: 'root', params: { title: { type: 'string', value: 'parent' } } }
      },
      children: [shape('a', 'A'), shape('b', 'B'), {
        uuid: 'subgroup', type: 'Group', userData: { pureJS3DGroup: 1 }, children: [{
          uuid: 'c', type: 'Mesh', geometry: { type: 'BoxGeometry' }, material: 'plain',
          userData: { pureJS3DShape: 1, pureJS3DParameters: {
            id: 'item', params: { title: { type: 'string', value: 'child' } }
          } }
        }]
      }]
    }
  };
  model.materials[0].map.params.extra = 'extra fallback';
  model.materials[0].map.bindings.extra = 'groups.root.title';
  const { createModel, update, textureParamsAt } = context.PureJS3DGroups;
  const instance = createModel(model);
  const [a, b, subgroup] = instance.children;
  const inherited = subgroup.children[0];
  assert.deepEqual(drawn, ['parent:fixed', 'A:fixed', 'B:fixed']);
  const aMap = a.material.map, bMap = b.material.map, inheritedMap = inherited.material.map;
  assert.equal(a.userData.pureJS3DTexture.params.title, 'fallback');
  assert.equal(textureParamsAt(a, a.userData.pureJS3DTexture).title, 'A');
  update(instance, a, { title: 'A2' });
  assert.notEqual(a.material.map, aMap);
  assert.equal(b.material.map, bMap);
  assert.equal(inherited.material.map, inheritedMap);
  update(instance, inherited, { title: 'other child' });
  assert.equal(inherited.material.map, inheritedMap);
  update(instance, instance, { title: 'parent2' });
  assert.notEqual(inherited.material.map, inheritedMap);
  assert.ok(drawn.includes('parent2:fixed'));
  const [session] = context.serializeModelRoots([instance], true);
  assert.equal(session.materials.find(m => m.map?.name === 'local').map.params.title, 'fallback');
  assert.equal(session.materials.find(m => m.map?.name === 'local').map.params.extra, 'extra fallback');
  assert.equal(session.materials.find(m => m.map?.name === 'inherited').map.params.title, 'fallback');
  const restored = createModel(session);
  assert.equal(textureParamsAt(restored.children[0], restored.children[0].userData.pureJS3DTexture).title, 'A2');
  for (const version of ['standard', 'standalone']) {
    const capture = { PureJS3DGroups: { version: 4, textureBindingVersion: 1, createModel: data => data } };
    vm.runInNewContext(context.generateModelJS(instance, version), { window: capture });
    const declaration = capture.Models.createModelGroup();
    assert.equal(declaration.materials.find(m => m.map?.name === 'local').map.params.title, 'fallback');
    assert.equal(declaration.materials.find(m => m.map?.name === 'inherited').map.params.title, 'fallback');
    const reloaded = createModel(declaration);
    update(reloaded, reloaded.children[1], { title: 'B2' });
    assert.equal(drawn.at(-1), 'B2:fixed');
    for (const detachedRoot of [inherited, subgroup]) {
      vm.runInNewContext(context.generateModelJS(detachedRoot, version), { window: capture });
      const detached = capture.Models.createModelGroup();
      const detachedMap = detached.materials.find(m => m.map?.name === 'inherited').map;
      assert.equal(detachedMap.params.title, 'parent2');
      assert.equal(detachedMap.bindings, undefined);
      createModel(detached);
      assert.equal(drawn.at(-1), 'parent2:fixed');
    }
    vm.runInNewContext(context.generateModelJS(a, version), { window: capture });
    const detachedLocal = capture.Models.createModelGroup();
    const localMap = detachedLocal.materials.find(m => m.map?.name === 'local').map;
    assert.equal(localMap.params.title, 'fallback');
    assert.equal(localMap.params.extra, 'parent2');
    assert.equal(localMap.bindings.title, 'groups.item.title');
    assert.equal(localMap.bindings.extra, undefined);
    const localInstance = createModel(detachedLocal);
    update(localInstance, localInstance, { title: 'A3' });
    assert.equal(drawn.at(-1), 'A3:fixed');
  }
  assert.equal(model.materials[0].map.params.title, 'fallback');
});

test('texture application failure rolls back committed parameters, geometry, material and transforms', (t) => {
  context.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }) };
  t.after(() => { delete context.document; });
  vm.runInContext(fs.readFileSync(path.join(root, 'models/procedural-texture.js'), 'utf8'), context);
  const rootGroup = context.Models.createDevice();
  const box = rootGroup.children[0];
  const { update } = context.PureJS3DGroups;
  box.userData.pureJS3DExpressions = {
    'position.x': 'groups.device.title === "changed" ? 7 : 0',
    'geometry.width': 'groups.device.title === "changed" ? 6 : 4'
  };
  const invalid = context.createGeometry('BoxGeometry');
  invalid.geometry.deleteAttribute('uv');
  rootGroup.add(invalid);
  const before = {
    geometry: box.geometry, material: box.material,
    faces: box.userData.pureJS3DBoxFaceTextures,
    position: box.position.x, matrix: box.matrix.clone()
  };
  assert.throws(() => update(rootGroup, rootGroup, { title: 'changed' }), /缺少 UV/);
  assert.equal(rootGroup.userData.pureJS3DParameters.params.title.value, '设备 A01');
  assert.equal(box.geometry, before.geometry);
  assert.equal(box.material, before.material);
  assert.equal(box.userData.pureJS3DBoxFaceTextures, before.faces);
  assert.equal(box.position.x, before.position);
  assert.ok(box.matrix.equals(before.matrix));
  rootGroup.remove(invalid);
  update(rootGroup, rootGroup, { title: 'changed' });
  assert.equal(box.geometry.parameters.width, 6);
  assert.equal(box.position.x, 7);
});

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
    assert.doesNotMatch(context.generateModelJS(group.children[0], version), /PureJS3DAnimations/);
    for (const [kind, source] of [
      ['group', context.generateModelJS(group, version)],
      ['shape', context.generateModelJS(shape, version)]
    ]) {
      const host = vm.createContext({ THREE, console });
      host.window = host;
      if (version === 'standard') {
        assert.doesNotMatch(source, /installPureJS3D|new THREE.ObjectLoader/);
        assert.throws(() => vm.runInContext(source, host), /标准版模型需要/);
        vm.runInContext(fs.readFileSync(path.join(root, 'group-runtime.js'), 'utf8'), host);
        assert.throws(() => vm.runInContext(source, host), /animation-runtime\.js/);
        vm.runInContext(fs.readFileSync(path.join(root, 'animation-runtime.js'), 'utf8'), host);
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

test('shared functions survive session, grouping with same-name helpers and repeated JS export', () => {
  const { createModel, update } = context.PureJS3DGroups;
  function offset(groups) { return scaleValue(groups.part.size); }
  function motion(elapsed) { return { self: { position: [scaleValue(elapsed), 0, 0] } }; }
  function part(scaleValue) {
    return createModel({
      functions: { scaleValue, offset, motion },
      materials: [], geometries: [],
      object: {
        uuid: 'root', type: 'Group',
        userData: {
          pureJS3DGroup: 1,
          pureJS3DParameters: { id: 'part', params: { size: { type: 'number', value: 2 } } }
        },
        children: [{
          uuid: 'moving', type: 'Group',
          userData: {
            pureJS3DGroup: 1,
            pureJS3DExpressions: { 'position.x': offset, 'position.y': offset },
            pureJS3DAnimations: [{
              name: 'move', type: 'parametric', params: {}, targets: { self: [] }, compute: 'motion'
            }]
          }
        }]
      }
    });
  }
  const rootGroup = new THREE.Group();
  rootGroup.userData.pureJS3DGroup = 1;
  rootGroup.add(part(value => value * 2), part(value => value * 3));
  const [snapshot] = context.serializeModelRoots([rootGroup], true);
  assert.equal(snapshot.functionLibraries.length, 2);
  let restored = createModel(JSON.parse(JSON.stringify(snapshot)));
  for (const version of ['standard', 'standalone']) {
    const source = context.generateModelJS(restored, version);
    assert.equal(source.match(/function offset\(/g).length, 2);
    vm.runInContext(source, context);
    restored = context.Models.createModelGroup();
    for (const [index, group] of restored.children.entries()) {
      const factor = index + 2;
      update(restored, group, { size: 4 });
      const target = group.children[0];
      assert.equal(target.position.y, 4 * factor);
      const player = context.PureJS3DAnimations.createPlayer(target);
      player.play('move');
      player.update(1);
      assert.equal(target.position.x, 5 * factor);
      player.stop();
      assert.equal(target.position.x, 4 * factor);
    }
  }
});

test('function references reject missing registrations, unsupported programs and unavailable closures', () => {
  const { createModel } = context.PureJS3DGroups;
  const expression = { 'position.x': () => 3 };
  const model = {
    materials: [], geometries: [],
    object: { uuid: 'g', type: 'Group', userData: { pureJS3DGroup: 1, pureJS3DExpressions: expression } }
  };
  assert.throws(() => createModel(model), /未注册/);
  const localOffset = 7;
  for (const [fn, message] of [
    [async () => 2, /同步函数/],
    [Math.sin, /独立编译/],
    [() => localOffset, /localOffset/]
  ]) {
    expression['position.x'] = fn;
    assert.throws(() => createModel({ ...model, functions: { calculate: fn } }), message);
  }
  delete model.object.userData.pureJS3DExpressions;
  model.object.userData.pureJS3DTexture = { type: 'canvas', name: 'missing', draw: 'notFound' };
  assert.throws(() => createModel(model), /旧节点贴图/);
  model.materials.push({ uuid: 'paint', type: 'MeshStandardMaterial', map: model.object.userData.pureJS3DTexture });
  delete model.object.userData.pureJS3DTexture;
  model.object.material = 'paint';
  assert.throws(() => createModel(model), /找不到公共函数 notFound/);
});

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
