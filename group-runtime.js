function installPureJS3DGroups(host) {
  if (host.PureJS3DGroups) {
    if (host.PureJS3DGroups.version !== 2) throw new Error('不兼容的模型声明版本。');
    if (host.PureJS3DGroups.boxFaceVersion === 2) return;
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

  function hasTransformExpressions(object) {
    return Object.keys(object?.userData.pureJS3DExpressions ?? {}).some(key => !key.startsWith('geometry.'));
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
        const edits = {};
        const info = object.isMesh && geometryInfo(object.geometry);
        for (const [property, source] of Object.entries(expressions)) {
          const match = /^(position|rotation|scale)\.([xyz])$/.exec(property);
          const key = property.startsWith('geometry.') && property.slice('geometry.'.length);
          if ((!match && !(info && key && Object.hasOwn(info.parameters, key))) ||
              typeof source !== 'string' || !source.trim()) {
            throw new Error(`不支持的属性表达式 ${property}。`);
          }
          if (match && !object.matrixAutoUpdate) throw new Error('手动更新矩阵的对象不能使用变换表达式。');
          const value = new Function('groups', `"use strict"; return (${source});`)(
            Object.freeze(Object.assign(Object.create(null), groups)));
          if (key) {
            if (value !== info.parameters[key]) edits[key] = value;
            continue;
          }
          if (!Number.isFinite(value)) throw new Error(`属性 ${property} 的表达式必须返回有限数字。`);
          changes.push({ object, property: match[1], axis: match[2], value });
        }
        if (Object.keys(edits).length) {
          changes.push({ object, geometry: buildGeometry(object, info.type, edits) });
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
    return commit(changes);
  }

  function apply(root) {
    return commit(collect(root, null, {}));
  }

  function commit(changes) {
    for (const { object, geometry, property, axis, value } of changes) {
      if (geometry) {
        object.geometry = geometry;
      } else {
        object[property][axis] = value;
        object.updateMatrix();
      }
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
        const faces = object.userData.pureJS3DBoxFaceTextures;
        if (faces !== undefined && (geometryInfo(object.geometry)?.type !== 'BoxGeometry' || !Array.isArray(faces) ||
            faces.length !== 6 || Array.from(faces).some(face => face !== null && (typeof face !== 'string' ||
              !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(face))))) {
          throw new Error('长方体六面贴图数据无效。');
        }
        const prepare = (material, faceURL) => {
          const base = baseMaterial(material);
          const currentURL = faceURL ?? url;
          if (!currentURL || (faceURL == null && own === undefined && base.map)) return base;
          if (overlays.get(material)?.url === currentURL) return material;
          if (!object.geometry.getAttribute('uv') || !base.color?.isColor || !('map' in base)) {
            throw new Error(`“${object.name || object.type}”缺少 UV 或材质不支持颜色贴图。`);
          }
          if (!textures.has(currentURL)) {
            const map = new host.THREE.TextureLoader().load(currentURL, undefined, undefined,
              () => console.error('贴图解码失败，请检查 Base64 图片数据。'));
            map.colorSpace = host.THREE.SRGBColorSpace;
            textures.set(currentURL, map);
          }
          const copy = base.clone();
          copy.color.set(0xffffff);
          copy.map = textures.get(currentURL);
          overlays.set(copy, { base, url: currentURL });
          return copy;
        };
        if (faces) {
          const materials = Array.isArray(object.material) ? object.material : Array(6).fill(object.material);
          if (materials.length !== 6) throw new Error('长方体材质必须对应六个面。');
          const material = materials.map((item, index) => prepare(item, faces[index]));
          if (!Array.isArray(object.material) || material.some((item, i) => item !== object.material[i])) {
            changes.push({ object, material, singleBoxMaterial: !Array.isArray(object.material) });
          }
        } else if (Array.isArray(object.material) && object.material.length &&
            (object.userData.pureJS3DBoxFaceSingleMaterial === true ||
              (object.userData.pureJS3DStandaloneBox === 1 &&
                object.material.every(item => baseMaterial(item) === baseMaterial(object.material[0]))))) {
          changes.push({ object, material: prepare(object.material[0]), clearSingleBoxMaterial: true });
        } else if (Array.isArray(object.material)) {
          const material = object.material.map(item => prepare(item));
          if (material.some((item, i) => item !== object.material[i])) changes.push({ object, material });
        } else {
          const material = prepare(object.material);
          if (material !== object.material) changes.push({ object, material });
        }
      }
      for (const child of object.children) visit(child, url);
    }
    visit(root, inherited);
    for (const { object, material, singleBoxMaterial, clearSingleBoxMaterial } of changes) {
      object.material = material;
      if (singleBoxMaterial) object.userData.pureJS3DBoxFaceSingleMaterial = true;
      if (clearSingleBoxMaterial) delete object.userData.pureJS3DBoxFaceSingleMaterial;
    }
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

  function setBoxFaceTexture(object, index, url) {
    if (!object?.isMesh || geometryInfo(object.geometry)?.type !== 'BoxGeometry' || !Number.isInteger(index) ||
        index < 0 || index >= 6 || (url !== null && typeof url !== 'string')) {
      throw new Error('长方体面贴图参数无效。');
    }
    const previous = object.userData.pureJS3DBoxFaceTextures;
    const faces = previous === undefined ? Array(6).fill(null) : [...previous];
    faces[index] = url;
    if (faces.every(face => face === null)) delete object.userData.pureJS3DBoxFaceTextures;
    else object.userData.pureJS3DBoxFaceTextures = faces;
    try {
      applyTextures(object);
    } catch (error) {
      if (previous === undefined) delete object.userData.pureJS3DBoxFaceTextures;
      else object.userData.pureJS3DBoxFaceTextures = previous;
      throw error;
    }
  }

  function createModel(model, params = {}) {
    const THREE = host.THREE;
    if (!model?.object) throw new Error('缺少模型对象树。');
    const root = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(model)));
    const ranges = new Map((model.drawRanges ?? []).map(([id, start, count]) => [id, [start, count]]));
    // Renew each shared resource only once per instance.
    const renewed = new Set();
    const renew = (resource) => {
      if (!resource || renewed.has(resource)) return;
      renewed.add(resource);
      resource.uuid = THREE.MathUtils.generateUUID();
    };
    root.traverse((child) => {
      if (!(child.isGroup && child.userData.pureJS3DGroup === 1) &&
          !(child.isMesh && child.userData.pureJS3DShape === 1)) {
        throw new Error('模型节点必须是声明的组或基础几何体。');
      }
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
    apply(root);
    setTexture(root, params.texture);
    return root;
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
    return { type, parameters };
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
    for (const key of Object.keys(edits)) {
      if (Object.hasOwn(object.userData.pureJS3DExpressions ?? {}, `geometry.${key}`)) {
        throw new Error(`几何参数 ${key} 由自定义参数控制，不能直接修改。`);
      }
    }
    object.geometry = buildGeometry(object, type, edits);
  }

  function buildGeometry(object, type, edits) {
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
    geometry.setDrawRange(old.drawRange.start, old.drawRange.count);
    geometry.userData = { ...old.userData };
    delete geometry.userData.pureJS3DGeometry;
    return geometry;
  }

  host.PureJS3DGroups = {
    version: 2, boxFaceVersion: 2, readParams, update, apply, createModel, hasTransformExpressions,
    primitives, geometryInfo, geometryLimits, changeGeometry,
    readOrigin, setModelOrigin, textureOwner, baseMaterial, applyTextures, setTexture, setBoxFaceTexture
  };
}

if (typeof window !== 'undefined') installPureJS3DGroups(window);
