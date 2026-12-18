function installPureJS3DGroups(host) {
  if (host.PureJS3DGroups) {
    if (host.PureJS3DGroups.version !== 1) throw new Error('不兼容的模型组参数版本。');
    if (host.PureJS3DGroups.changeGeometry) return;
  }

  function readParams(group) {
    const data = group.userData.pureJS3DParameters;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        typeof data.id !== 'string' || !/^[A-Za-z_]\w*$/.test(data.id) ||
        !data.params || typeof data.params !== 'object' || Array.isArray(data.params)) {
      throw new Error('模型组参数声明无效。');
    }
    const values = Object.create(null);
    for (const [key, descriptor] of Object.entries(data.params)) {
      if (!/^[A-Za-z_]\w*$/.test(key) || !descriptor || typeof descriptor !== 'object' ||
          Array.isArray(descriptor) || (descriptor.label !== undefined && typeof descriptor.label !== 'string')) {
        throw new Error(`参数 ${key} 的声明无效。`);
      }
      if (descriptor.type === 'number') {
        if (!Number.isFinite(descriptor.value) ||
            (descriptor.min !== undefined && (!Number.isFinite(descriptor.min) || descriptor.value < descriptor.min)) ||
            (descriptor.max !== undefined && (!Number.isFinite(descriptor.max) || descriptor.value > descriptor.max)) ||
            (descriptor.step !== undefined && (!Number.isFinite(descriptor.step) || descriptor.step <= 0))) {
          throw new Error(`参数 ${key} 的数值无效。`);
        }
      } else if (descriptor.type === 'color') {
        if (typeof descriptor.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(descriptor.value)) {
          throw new Error(`参数 ${key} 的颜色无效。`);
        }
      } else {
        throw new Error(`参数 ${key} 的类型无效。`);
      }
      values[key] = descriptor.value;
    }
    return values;
  }

  function validateValue(descriptor, value, key) {
    const candidate = { ...descriptor, value };
    readParams({ userData: { pureJS3DParameters: { id: 'group', params: { [key]: candidate } } } });
  }

  function collect(root, changedGroup, overrides) {
    if (!root?.isObject3D) throw new Error('参数根对象无效。');
    const changes = [];
    let found = !changedGroup;
    const visit = (object, inherited) => {
      const groups = Object.assign(Object.create(null), inherited);
      if (object.userData.pureJS3DParameters !== undefined) {
        if (!object.isGroup) throw new Error('只有模型组可以声明组参数。');
        const values = readParams(object);
        const id = object.userData.pureJS3DParameters.id;
        if (Object.hasOwn(groups, id)) throw new Error(`祖先组的参数标识 ${id} 重复。`);
        if (object === changedGroup) {
          found = true;
          for (const [key, value] of Object.entries(overrides)) {
            const descriptor = object.userData.pureJS3DParameters.params[key];
            if (!descriptor) throw new Error(`组参数 ${key} 不存在。`);
            validateValue(descriptor, value, key);
            values[key] = value;
          }
        }
        groups[id] = Object.freeze(values);
      }
      const expressions = object.userData.pureJS3DExpressions;
      if (expressions !== undefined) {
        if (!expressions || typeof expressions !== 'object' || Array.isArray(expressions)) {
          throw new Error('属性表达式声明无效。');
        }
        for (const [property, source] of Object.entries(expressions)) {
          const match = /^(position|rotation|scale)\.([xyz])$/.exec(property);
          if (!match || typeof source !== 'string' || !source.trim()) {
            throw new Error(`不支持的属性表达式 ${property}。`);
          }
          if (!object.matrixAutoUpdate) throw new Error('手动更新矩阵的对象不能使用变换表达式。');
          const value = new Function('groups', `"use strict"; return (${source});`)(
            Object.freeze(Object.assign(Object.create(null), groups)));
          if (!Number.isFinite(value)) throw new Error(`属性 ${property} 的表达式必须返回有限数字。`);
          changes.push({ object, property: match[1], axis: match[2], value });
        }
      }
      for (const child of object.children) visit(child, groups);
    };
    visit(root, {});
    if (!found) throw new Error('组不在参数作用范围中。');
    return changes;
  }

  function update(root, group, values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('参数值必须是对象。');
    const changes = collect(root, group, values);
    for (const [key, value] of Object.entries(values)) {
      group.userData.pureJS3DParameters.params[key].value = value;
    }
    for (const { object, property, axis, value } of changes) {
      object[property][axis] = value;
      object.updateMatrix();
    }
    return changes.length;
  }

  function apply(root) {
    const changes = collect(root, null, {});
    for (const { object, property, axis, value } of changes) {
      object[property][axis] = value;
      object.updateMatrix();
    }
    return changes.length;
  }

  const overlays = new WeakMap();

  function textureOwner(object) {
    for (let node = object; node; node = node.parent) {
      if (node.userData.pureJS3DTexture !== undefined) return node;
    }
    return null;
  }

  function baseMaterial(material) {
    return overlays.get(material)?.base ?? material;
  }

  function applyTextures(root, inherited = textureOwner(root.parent)?.userData.pureJS3DTexture) {
    const textures = new Map();
    const changes = [];
    function visit(object, parentURL) {
      const own = object.userData.pureJS3DTexture;
      const url = own === undefined ? parentURL : own;
      if ((object === root || own !== undefined) && url !== undefined && (typeof url !== 'string' ||
          !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url))) {
        throw new Error('贴图必须为 PNG、JPEG 或 WebP 的 Base64 数据 URL。');
      }
      if (object.isMesh) {
        const prepare = (material) => {
          const base = baseMaterial(material);
          if (!url || (own === undefined && base.map)) return base;
          if (overlays.get(material)?.url === url) return material;
          if (!object.geometry.getAttribute('uv') || !base.color?.isColor || !('map' in base)) {
            throw new Error(`“${object.name || object.type}”缺少 UV 或材质不支持颜色贴图。`);
          }
          if (!textures.has(url)) {
            const map = new host.THREE.TextureLoader().load(url, undefined, undefined,
              () => console.error('贴图解码失败，请检查 Base64 图片数据。'));
            map.colorSpace = host.THREE.SRGBColorSpace;
            textures.set(url, map);
          }
          const copy = base.clone();
          copy.color.set(0xffffff);
          copy.map = textures.get(url);
          overlays.set(copy, { base, url });
          return copy;
        };
        if (Array.isArray(object.material)) {
          const material = object.material.map(prepare);
          if (material.some((item, i) => item !== object.material[i])) changes.push({ object, material });
        } else {
          const material = prepare(object.material);
          if (material !== object.material) changes.push({ object, material });
        }
      }
      for (const child of object.children) visit(child, url);
    }
    visit(root, inherited);
    for (const { object, material } of changes) object.material = material;
  }

  function setTexture(root, url, inherited) {
    const previous = root.userData.pureJS3DTexture;
    if (url === null) delete root.userData.pureJS3DTexture;
    else if (url !== undefined) root.userData.pureJS3DTexture = url;
    try {
      applyTextures(root, inherited);
    } catch (error) {
      if (previous === undefined) delete root.userData.pureJS3DTexture;
      else root.userData.pureJS3DTexture = previous;
      throw error;
    }
  }

  function createGroup(snapshots, params = {}) {
    const THREE = host.THREE;
    const group = new THREE.Group();
    group.name = 'ModelGroup';
    group.userData.pureJS3DGroup = 1;
    const loader = new THREE.ObjectLoader();
    // Renew each shared resource only once per instance.
    const renewed = new Set();
    const renew = (resource) => {
      if (!resource || renewed.has(resource)) return;
      renewed.add(resource);
      resource.uuid = THREE.MathUtils.generateUUID();
    };
    for (const { snapshot, drawRanges } of snapshots) {
      const object = loader.parse(JSON.parse(JSON.stringify(snapshot)));
      const ranges = new Map(drawRanges.map(([id, start, count]) => [id, [start, count]]));
      object.traverse((child) => {
        const range = child.geometry && ranges.get(child.geometry.uuid);
        if (range) child.geometry.setDrawRange(range[0], range[1] === null ? Infinity : range[1]);
        renew(child);
        renew(child.geometry);
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of materials) {
          if (!material) continue;
          renew(material);
          for (const value of Object.values(material)) {
            if (value?.isTexture) { renew(value); renew(value.source); }
          }
        }
      });
      group.add(object);
      setTexture(object, params?.texture);
    }
    apply(group);
    return group;
  }

  function readOrigin(object) {
    const values = object.userData.pureJS3DOrigin === undefined ? [0, 0, 0] : object.userData.pureJS3DOrigin;
    if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
      throw new Error('原点必须为三个有限数字组成的数组。');
    }
    return new host.THREE.Vector3(...values);
  }

  function setModelOrigin(object, origin) {
    if (!origin.toArray().every(Number.isFinite)) throw new Error('原点坐标必须为有限数字。');
    const delta = origin.clone().sub(readOrigin(object));
    const positions = object.children.map((child) => {
      const position = child.matrixAutoUpdate
        ? child.position.clone()
        : new host.THREE.Vector3().setFromMatrixPosition(child.matrix);
      return position.sub(delta);
    });
    if (positions.some((position) => !position.toArray().every(Number.isFinite))) {
      throw new Error('原点偏移过大，无法计算模型内部坐标。');
    }
    object.children.forEach((child, index) => {
      child.position.copy(positions[index]);
      if (child.matrixAutoUpdate) child.updateMatrix();
      else child.matrix.setPosition(child.position);
      child.matrixWorldNeedsUpdate = true;
    });
    object.userData.pureJS3DOrigin = origin.toArray();
  }

  function applyPartTransformEdits(root, entries) {
    for (const { path, edits } of entries) {
      let object = root;
      for (const index of path) {
        object = object.children[index];
        if (!object) throw new Error('模型部件的层级发生变化，无法恢复编辑。');
      }
      if (!object.matrixAutoUpdate) throw new Error('不能编辑手动更新矩阵的部件。');
      for (const [property, values] of Object.entries(edits)) {
        if (!['position', 'rotation', 'scale'].includes(property) ||
            !values || typeof values !== 'object' || Array.isArray(values)) {
          throw new Error('部件变换编辑数据无效。');
        }
        for (const [axis, value] of Object.entries(values)) {
          if (!['x', 'y', 'z'].includes(axis) || !Number.isFinite(value)) {
            throw new Error('部件变换编辑数据无效。');
          }
          object[property][axis] = value;
        }
      }
      object.userData.pureJS3DPartEdits = JSON.parse(JSON.stringify(edits));
      object.updateMatrix();
    }
  }

  const primitives = {
    BoxGeometry: '长方体', SphereGeometry: '球体', CylinderGeometry: '圆柱体',
    ConeGeometry: '圆锥体', CapsuleGeometry: '胶囊体', PlaneGeometry: '平面',
    CircleGeometry: '圆形', RingGeometry: '圆环面', TorusGeometry: '圆环体',
    TorusKnotGeometry: '圆环结', TetrahedronGeometry: '正四面体',
    OctahedronGeometry: '正八面体', DodecahedronGeometry: '正十二面体',
    IcosahedronGeometry: '正二十面体'
  };

  function geometryInfo(geometry) {
    if (!geometry) return null;
    const { type, parameters } = geometry.userData.pureJS3DGeometry ?? geometry;
    if (!Object.hasOwn(primitives, type) || !parameters) return null;
    return { type, parameters, edits: geometry.userData.pureJS3DGeometryEdits };
  }

  function geometryLimits(type, key) {
    if (key === 'detail') return { min: 0, max: 32, step: 1 };
    if (key === 'p' || key === 'q') return { min: 1, step: 1 };
    if (!/segments$/i.test(key)) return key.endsWith('Start') ? {} : { min: 0 };
    let min = 1;
    if (['segments', 'radialSegments', 'thetaSegments'].includes(key) ||
        (type === 'SphereGeometry' && key === 'widthSegments')) min = 3;
    if (type === 'SphereGeometry' && key === 'heightSegments') min = 2;
    return { min, max: 256, step: 1 };
  }

  function changeGeometry(object, type, edits) {
    const old = object.geometry;
    const info = geometryInfo(old);
    if (!info || info.type !== type) throw new Error('基础几何体类型已改变，无法恢复参数。');
    const parameters = { ...info.parameters, ...edits };
    for (const [key, value] of Object.entries(parameters)) {
      if (!Object.hasOwn(info.parameters, key)) throw new Error(`未知几何参数 ${key}。`);
      if (key === 'openEnded') {
        if (typeof value !== 'boolean') throw new Error('openEnded 必须是布尔值。');
        continue;
      }
      const { min = -Infinity, max = Infinity, step } = geometryLimits(type, key);
      if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value)) ||
          (step && !Number.isSafeInteger(value)) || value < min || value > max ||
          (value === 0 && ['width', 'height', 'depth', 'radius', 'outerRadius', 'tube'].includes(key))) {
        throw new Error(`几何参数 ${key} 无效。`);
      }
    }
    const origin = readOrigin(object);
    const geometry = host.THREE[type].fromJSON(parameters);
    if (origin.lengthSq()) geometry.translate(-origin.x, -origin.y, -origin.z);
    geometry.name = old.name;
    geometry.userData = { ...old.userData, pureJS3DGeometryEdits: { ...info.edits, ...edits } };
    delete geometry.userData.pureJS3DGeometry;
    object.geometry = geometry;
  }

  function applyPartOverrides(root, entries, allowMissing = false) {
    const parts = new Map();
    if (entries.some((entry) => entry.id !== undefined)) {
      root.traverse((object) => {
        const id = object.userData.pureJS3DPartId;
        if (id === undefined) return;
        if (typeof id !== 'string' || !id || parts.has(id)) {
          throw new Error('模型部件标识必须是唯一的非空字符串。');
        }
        parts.set(id, object);
      });
    }
    for (const entry of entries) {
      let object = entry.id === undefined ? root : parts.get(entry.id);
      if (entry.id === undefined) {
        for (const index of entry.path) object = object?.children[index];
      }
      if (!object && entry.id !== undefined && allowMissing) continue;
      if (!object || object.type !== entry.type ||
          (entry.id === undefined && object.name !== entry.name)) {
        throw new Error('部件的层级或类型发生变化，无法恢复动画或贴图、几何参数。');
      }
      if (entry.geometry) changeGeometry(object, entry.geometry.type, entry.geometry.edits);
      if (entry.animations !== undefined) {
        object.userData.pureJS3DAnimations = host.PureJS3DAnimations.validate(entry.animations);
      }
      if (entry.texture !== undefined) object.userData.pureJS3DTexture = entry.texture;
    }
  }

  function createModel(build, params, data) {
    const object = build(params);
    setModelOrigin(object, new host.THREE.Vector3(...data.origin));
    if (Object.entries(data.defaults).every(([key, value]) =>
      Object.is(params?.[key]?.value ?? params?.[key] ?? value, value))) {
      applyPartTransformEdits(object, data.partEdits);
    }
    applyPartOverrides(object, data.partOverrides ?? data.partAnimations, true);
    const texture = Object.hasOwn(data.defaults, 'texture') ? undefined : params?.texture;
    setTexture(object, texture === undefined ? data.texture : texture);
    object.userData.pureJS3DAnimations = host.PureJS3DAnimations.validate(data.animations);
    return object;
  }

  host.PureJS3DGroups = {
    version: 1, readParams, update, apply, createGroup, createModel,
    primitives, geometryInfo, geometryLimits, changeGeometry,
    readOrigin, setModelOrigin, applyPartTransformEdits, applyPartOverrides,
    applyPartAnimations: applyPartOverrides, textureOwner, baseMaterial, applyTextures, setTexture
  };
}

if (typeof window !== 'undefined') installPureJS3DGroups(window);
