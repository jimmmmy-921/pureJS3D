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
const { readOrigin, setModelOrigin, applyPartTransformEdits, applyPartOverrides, textureOwner, baseMaterial } = context.PureJS3DGroups;
Object.assign(context, { readOrigin, setModelOrigin, applyPartTransformEdits, applyPartOverrides, textureOwner, baseMaterial });
context.Models = {};
vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);

function loadFunction(name) {
  const start = html.indexOf(`        function ${name}(`);
  assert.notEqual(start, -1, `${name} not found`);
  const end = html.indexOf('\n        }\n', start);
  assert.notEqual(end, -1, `${name} end not found`);
  vm.runInContext(html.slice(start, end + '\n        }'.length), context);
}

for (const name of [
  'parameterName', 'templateName', 'exportRuntime',
  'containsObject', 'partTransformBindings', 'generateModelBody',
  'collectPartOverrides',
  'generateModelJS', 'serializeModelRoots', 'generateModelGroupJS',
  'preservePartEdits', 'createGeometry', 'isLegacyGeometry', 'isModelGroup', 'isModelPart', 'isSelectable'
]) loadFunction(name);

function example() {
  const schema = context.Models.exampleParams;
  const params = Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, value.value]));
  const object3D = context.Models.createExample(params);
  return {
    modelFunctionName: 'createExample', schema, params, object3D,
    template: context.Models.exampleTemplate
  };
}

test('added geometries are independently selectable mesh leaves across snapshots and export', () => {
  context.instances = [];
  context.registryScripts = new WeakMap();
  context.animationPreview = null;
  const { primitives, changeGeometry, geometryInfo } = context.PureJS3DGroups;
  for (const type of Object.keys(primitives)) {
    const object3D = context.createGeometry(type);
    assert.equal(object3D.geometry.type, type);
    assert.notEqual(object3D.geometry, context.createGeometry(type).geometry);
    const key = Object.keys(object3D.geometry.parameters)[0];
    changeGeometry(object3D, type, { [key]: 0.75 });
    const snapshot = context.serializeModelRoots([object3D], true)[0];
    vm.runInContext(context.generateModelGroupJS([object3D]), context);
    for (const shape of [object3D, new THREE.ObjectLoader().parse(snapshot.snapshot),
      context.Models.createModelGroup().children[0]]) {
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

test('previous editor geometry wrappers expose only one selectable node', () => {
  const wrapper = new THREE.Group();
  const mesh = context.createGeometry('SphereGeometry');
  wrapper.add(mesh);
  context.instances = [{ object3D: wrapper, modelFunctionName: 'createGeometrySphere' }];
  assert.equal(context.isSelectable(wrapper), true);
  assert.equal(context.isSelectable(mesh), false);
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
  const [{ snapshot }] = context.serializeModelRoots([mesh], true);
  const restored = new THREE.ObjectLoader().parse(snapshot);
  restored.geometry.computeBoundingBox();
  assert.equal(restored.geometry.boundingBox.min.x, -3);
  changeGeometry(restored, 'BoxGeometry', { width: 6 });
  restored.geometry.computeBoundingBox();
  assert.equal(restored.geometry.boundingBox.min.x, -4);
});

test('model export reapplies only edited geometry fields when group parameters change', () => {
  const instance = example();
  context.PureJS3DGroups.changeGeometry(instance.object3D.children[0], 'BoxGeometry', { widthSegments: 4 });
  vm.runInContext(context.generateModelJS(instance), context);
  const body = context.Models.createExample({ size: 3 }).children[0];
  assert.equal(body.geometry.parameters.width, 3);
  assert.equal(body.geometry.parameters.widthSegments, 4);
});

test('parameter bindings lock only declared axes and old parameterized models stay read-only', () => {
  const instance = example();
  context.instances = [instance];
  const [body, base] = instance.object3D.children;
  const bodyBindings = context.partTransformBindings(body);
  assert.equal(bodyBindings.locked.has('position.y'), true);
  assert.equal(bodyBindings.locked.has('position.x'), false);
  assert.equal(context.partTransformBindings(base).locked.size, 0);
  delete base.userData.pureJS3DParameterBindings;
  assert.equal(context.partTransformBindings(base).locked, null);
  base.userData.pureJS3DParameterBindings = { 'position.x': ['missing'] };
  assert.equal(context.partTransformBindings(base).locked, null);
  base.matrixAutoUpdate = false;
  assert.equal(context.partTransformBindings(base).locked, null);
});

test('model export preserves part transforms and clears them for different parameters', () => {
  const instance = example();
  const body = instance.object3D.children[0];
  body.position.x = 3;
  body.rotation.z = 0.75;
  body.userData.pureJS3DPartEdits = { position: { x: 3 }, rotation: { z: 0.75 } };
  const source = context.generateModelJS(instance);
  vm.runInContext(source, context);

  const restored = context.Models.createExample();
  assert.equal(restored.children[0].position.x, 3);
  assert.equal(restored.children[0].rotation.z, 0.75);
  assert.equal(restored.children[0].position.y, 1.4);
  assert.equal(context.Models.createExample({ size: 2 }).children[0].position.x, 0);
  assert.equal(context.Models.createExample.pureJS3DRebuild(instance.params).children[0].position.x, 0);

  instance.object3D = restored;
  vm.runInContext(context.generateModelJS(instance), context);
  assert.equal(context.Models.createExample().children[0].position.x, 3);
});

test('part edit replay rejects missing paths and invalid values', () => {
  const rootObject = example().object3D;
  assert.throws(() => context.applyPartTransformEdits(rootObject, [
    { path: [99], edits: { position: { x: 1 } } }
  ]), /层级发生变化/);
  assert.throws(() => context.applyPartTransformEdits(rootObject, [
    { path: [0], edits: { position: { x: Infinity } } }
  ]), /数据无效/);
});

test('model export preserves the current part position after changing the origin', () => {
  const instance = example();
  const body = instance.object3D.children[0];
  body.position.x = 3;
  body.userData.pureJS3DPartEdits = { position: { x: 3 } };
  context.setModelOrigin(instance.object3D, new context.THREE.Vector3(1, 0, 0));
  assert.equal(body.position.x, 2);
  vm.runInContext(context.generateModelJS(instance), context);
  assert.equal(context.Models.createExample().children[0].position.x, 2);
});

test('group export excludes selected root transform and preserves descendant transforms', () => {
  const group = new THREE.Group();
  group.userData.pureJS3DGroup = 1;
  group.position.set(3, -2, 5);
  group.rotation.set(0.3, 0.6, -0.5);
  group.scale.set(2, 3, 4);
  const child = new THREE.Group();
  child.position.set(1, 2, 3);
  child.rotation.y = 0.4;
  child.scale.set(1.5, 0.5, 2);
  group.add(child);
  group.updateMatrixWorld(true);
  const original = group.matrix.clone();
  const childMatrix = child.matrix.clone();
  context.instances = [];
  context.registryScripts = new WeakMap();
  context.animationPreview = null;
  vm.runInContext(context.generateModelGroupJS([group]), context);
  const restored = context.Models.createModelGroup().children[0];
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
  context.instances = [];
  vm.runInContext(context.generateModelGroupJS([outer]), context);
  const restored = context.Models.createModelGroup().children[0];
  assert.equal(restored.children[1].children[0].position.x, 2);
  context.PureJS3DGroups.update(restored, restored, { width: 4 });
  assert.equal(restored.children[1].children[0].position.x, 3);
  assert.throws(() => context.generateModelGroupJS([inner]), /无法导出组参数/);
});

test('group export exposes a readable nested declaration and keeps resource isolation', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const outer = context.Models.createParameterGroups();
  outer.userData.extra = JSON.parse('{"__proto__":{"value":7}}');
  context.PureJS3DGroups.apply(outer);
  context.instances = [];
  const source = context.generateModelGroupJS([outer]);
  assert.match(source, /const snapshots = \[\n/);
  assert.ok(source.indexOf('"children": [') < source.indexOf('"geometries": ['));
  assert.match(source, /\["__proto__"\]: \{/);
  vm.runInContext(source, context);
  const first = context.Models.createModelGroup().children[0];
  const second = context.Models.createModelGroup().children[0];
  assert.equal(first.children[1].children[0].name, '球体');
  assert.equal(first.userData.extra.__proto__.value, 7);
  assert.equal(Object.hasOwn(first.userData.extra, '__proto__'), true);
  assert.notEqual(first.children[0].geometry, second.children[0].geometry);
  assert.notEqual(first.children[0].geometry.uuid, second.children[0].geometry.uuid);
  assert.equal(first.children[0].material.color.getHexString(), '3b82f6');
  const edited = source.replace('"value": 2,', '"value": 4,');
  assert.notEqual(edited, source);
  vm.runInContext(edited, context);
  const changed = context.Models.createModelGroup().children[0];
  assert.equal(changed.children[0].position.x, -2);
  assert.equal(changed.children[1].children[0].position.x, 2.5);
});

test('declarative example creates independent objects without editor runtime', () => {
  const host = vm.createContext({ THREE, console });
  host.window = host;
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), host);
  const first = host.Models.createParameterGroups();
  const second = host.Models.createParameterGroups();
  assert.equal(first.children[0].geometry.type, 'BoxGeometry');
  assert.equal(first.children[1].children[0].geometry.parameters.radius, 0.5);
  assert.equal(first.userData.pureJS3DParameters.params.width.value, 2);
  assert.notEqual(first.uuid, second.uuid);
  assert.notEqual(first.children[0].geometry.uuid, second.children[0].geometry.uuid);
  first.userData.pureJS3DParameters.params.width.value = 3;
  assert.equal(second.userData.pureJS3DParameters.params.width.value, 2);
});

test('declared shape export excludes its transform and ancestor bindings', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
  const outer = context.Models.createParameterGroups();
  context.PureJS3DGroups.apply(outer);
  const shape = outer.children[1].children[0];
  shape.position.y = 3;
  shape.userData.pureJS3DAnimations = [partAnimation()];
  context.instances = [];
  vm.runInContext(context.generateModelGroupJS([shape]), context);
  const restored = context.Models.createModelGroup().children[0];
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

for (const version of ['standard', 'standalone']) {
  test(`${version} embeds textures, supports overrides and freezes inherited shape maps`, (t) => {
    t.mock.method(THREE.TextureLoader.prototype, 'load', url => new THREE.Texture({ src: url }));
    const { setTexture } = context.PureJS3DGroups;
    const first = 'data:image/png;base64,AAAA';
    const second = 'data:image/png;base64,BBBB';
    const third = 'data:image/png;base64,CCCC';
    vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
    context.instances = [];
    const model = example();
    const group = context.Models.createParameterGroups();
    for (const object of [model.object3D, group]) {
      setTexture(object, first);
      setTexture(object.children[0], second);
    }
    const inherited = group.children[1].children[0];
    const before = inherited.material;
    for (const [object, source] of [
      [group, context.generateModelGroupJS([group], version)],
      [model.object3D, context.generateModelJS(model, version)]
    ]) {
      assert.equal(source.split(first).length, 2);
      vm.runInContext(source, context);
      const create = params => object === group ? context.Models.createModelGroup(params).children[0]
        : context.Models.createExample(params);
      const part = obj => object === group ? obj.children[1].children[0] : obj.children[1];
      assert.equal(part(create()).material.map.image.src, first);
      const changed = create({ texture: third });
      assert.equal(part(changed).material.map.image.src, third);
      assert.equal(changed.children[0].material.map.image.src, second);
      assert.equal(part(create({ texture: null })).material.map, null);
    }
    assert.equal(inherited.material, before);
    vm.runInContext(context.generateModelGroupJS([inherited], version), context);
    assert.equal(context.Models.createModelGroup().children[0].material.map.image.src, first);
  });

  test(`${version} exports run with the advertised dependencies for models, groups and shapes`, () => {
    vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(root, 'models/parameter-groups.js'), 'utf8'), context);
    context.instances = [];
    const model = example();
    model.object3D.children[0].userData.pureJS3DAnimations = [partAnimation()];
    const group = context.Models.createParameterGroups();
    const shape = group.children[1].children[0];
    shape.userData.pureJS3DAnimations = [partAnimation()];
    for (const [kind, source] of [
      ['model', context.generateModelJS(model, version)],
      ['group', context.generateModelGroupJS([group], version)],
      ['shape', context.generateModelGroupJS([shape], version)]
    ]) {
      const host = vm.createContext({ THREE, console });
      host.window = host;
      if (version === 'standard') {
        assert.doesNotMatch(source, /installPureJS3D|new THREE.ObjectLoader|function applyPartAnimations/);
        assert.throws(() => vm.runInContext(source, host), /标准版模型需要/);
        for (const file of ['animation-runtime.js', 'group-runtime.js']) {
          vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), host);
        }
      }
      vm.runInContext(source, host);
      let target;
      if (kind === 'model') {
        target = host.Models.createExample({ size: 3 }).children[0];
        assert.equal(target.geometry.parameters.width, 3);
        assert.equal(host.Models.exampleTemplate, model.template);
      } else {
        const wrapper = host.Models.createModelGroup();
        target = wrapper.children[0];
        if (kind === 'group') {
          host.PureJS3DGroups.update(wrapper, target, { width: 4 });
          target = target.children[1].children[0];
          assert.equal(target.position.x, 2.5);
        }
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

test('model export preserves part animations for different model parameters', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const instance = example();
  instance.object3D.children[0].userData.pureJS3DAnimations = [partAnimation()];
  vm.runInContext(context.generateModelJS(instance), context);
  const restored = context.Models.createExample({ size: 2 });
  const part = restored.children[0];
  assert.equal(part.userData.pureJS3DAnimations[0].name, 'part move');
  const player = context.PureJS3DAnimations.createPlayer(part);
  player.play('part move', 'once');
  player.update(1);
  assert.equal(part.position.x, 1);
  player.stop();
  assert.equal(part.position.x, 0);
});

test('parameterized animations on parts survive model export', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const instance = example();
  instance.object3D.children[0].userData.pureJS3DAnimations = [{
    name: 'spin', type: 'parametric', targets: { self: [] },
    params: { speed: { type: 'number', value: 90 } },
    source: 'return { self: { rotation: [0, 0, elapsed * p.speed] } };'
  }];
  vm.runInContext(context.generateModelJS(instance), context);
  const part = context.Models.createExample().children[0];
  const player = context.PureJS3DAnimations.createPlayer(part);
  player.play('spin', 'once');
  player.update(1);
  assert.ok(Math.abs(part.rotation.z - Math.PI / 2) < 1e-10);
  player.stop();
  assert.ok(Math.abs(part.rotation.z) < 1e-10);
});

test('part animations follow stable ids during rebuild, including deletion', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const old = example().object3D;
  old.children[0].userData.pureJS3DAnimations = [partAnimation()];
  old.children[1].userData.pureJS3DAnimations = [];
  const rebuilt = context.Models.createExample({ size: 2 });
  rebuilt.children.reverse();
  context.applyPartOverrides(rebuilt, context.collectPartOverrides(old), true);
  const body = rebuilt.children.find((part) => part.userData.pureJS3DPartId === 'body');
  const base = rebuilt.children.find((part) => part.userData.pureJS3DPartId === 'base');
  assert.equal(body.userData.pureJS3DAnimations[0].name, 'part move');
  assert.equal(base.userData.pureJS3DAnimations.length, 0);
  body.userData.pureJS3DAnimations[0].name = 'changed';
  assert.equal(old.children[0].userData.pureJS3DAnimations[0].name, 'part move');
});

test('part animations without identifiers reject mismatched rebuilt paths', () => {
  const original = new THREE.Group();
  const child = new THREE.Mesh();
  child.name = 'part';
  child.userData.pureJS3DAnimations = [partAnimation()];
  original.add(child);
  const rebuilt = original.clone();
  context.applyPartOverrides(rebuilt, context.collectPartOverrides(original), true);
  assert.equal(rebuilt.children[0].userData.pureJS3DAnimations[0].name, 'part move');
  rebuilt.children[0].name = 'different';
  assert.throws(() => context.applyPartOverrides(rebuilt, context.collectPartOverrides(original), true), /无法恢复动画/);
});

test('model export rejects ambiguous identifiers on animated parts', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const instance = example();
  instance.object3D.children[0].userData.pureJS3DAnimations = [partAnimation()];
  instance.object3D.children[1].userData.pureJS3DPartId = 'body';
  assert.throws(() => context.generateModelJS(instance), /标识必须是唯一/);
});

test('parameter rebuild preserves unbound part edits by stable identity', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const instance = example();
  const previous = instance.object3D;
  const old = previous.children[0];
  old.position.x = 7;
  old.userData.pureJS3DPartEdits = { position: { x: 7 } };
  const rebuilt = context.Models.createExample({ size: 2, color: '#123456' });
  rebuilt.children.reverse();
  context.preservePartEdits(previous, rebuilt, instance.schema);
  const body = rebuilt.children.find((child) => child.userData.pureJS3DPartId === 'body');
  assert.equal(body.position.x, 7);
  assert.equal(body.position.y, 1.6);
  assert.equal(body.geometry.parameters.width, 2);
  assert.equal(body.material.color.getHexString(), '123456');
});

test('parameter rebuild drops disappeared or newly bound part edits and rejects duplicate ids', () => {
  vm.runInContext(fs.readFileSync(path.join(root, 'models/model.js'), 'utf8'), context);
  const previous = example().object3D;
  previous.children[0].position.x = 7;
  previous.children[0].userData.pureJS3DPartEdits = { position: { x: 7 } };
  const rebuilt = example().object3D;
  rebuilt.children[0].userData.pureJS3DParameterBindings['position.x'] = ['size'];
  context.preservePartEdits(previous, rebuilt, context.Models.exampleParams);
  assert.equal(rebuilt.children[0].position.x, 0);
  assert.equal(rebuilt.children[0].userData.pureJS3DPartEdits, undefined);
  rebuilt.remove(rebuilt.children[0]);
  assert.doesNotThrow(() => context.preservePartEdits(previous, rebuilt, context.Models.exampleParams));
  rebuilt.children[0].userData.pureJS3DPartId = 'body';
  const duplicate = new THREE.Group();
  duplicate.userData.pureJS3DPartId = 'body';
  rebuilt.add(duplicate);
  assert.throws(() => context.preservePartEdits(previous, rebuilt, context.Models.exampleParams), /标识必须是唯一/);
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
