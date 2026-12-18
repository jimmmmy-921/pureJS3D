function installPureJS3DGroups(host) {
  if (host.PureJS3DGroups) {
    if (host.PureJS3DGroups.version !== 4 || host.PureJS3DGroups.textureBindingVersion !== 1) {
      throw new Error('不兼容的模型运行时，请使用最新的第 4 版运行时。');
    }
    return;
  }

  // Keep each model's helpers in one lexical scope, even after grouping unrelated models.
  const compiledLibraries = new WeakMap();

  function librarySource(library) {
    const definitions = Object.entries(library).map(([name, source]) => {
      if (!/^[A-Za-z_$][\w$]*$/.test(name) || typeof source !== 'string') {
        throw new Error(`公共函数 ${name} 的名称或源码无效。`);
      }
      return `    const ${name} = (${source});`;
    });
    return `(() => {\n    "use strict";\n${definitions.join('\n')}\n    return { ${Object.keys(library).join(', ')} };\n  })()`;
  }

  function resolveFunction(reference) {
    const { library, pureJS3DFunction: name } = reference ?? {};
    if (!library || typeof library !== 'object' || typeof name !== 'string' || !Object.hasOwn(library, name)) {
      throw new Error(`找不到公共函数 ${name ?? reference}。`);
    }
    if (!compiledLibraries.has(library)) {
      let functions;
      try {
        functions = new Function(`return ${librarySource(library)};`)();
      } catch (error) {
        throw new Error(`公共函数无法独立编译：${error.message}`, { cause: error });
      }
      for (const [key, fn] of Object.entries(functions)) {
        if (Object.prototype.toString.call(fn) !== '[object Function]' || /^class\b/.test(Function.prototype.toString.call(fn))) {
          throw new Error(`公共函数 ${key} 必须是同步函数。`);
        }
      }
      compiledLibraries.set(library, functions);
    }
    return compiledLibraries.get(library)[name];
  }

  function modelData(model) {
    const { functions, functionLibraries = [], ...data } = model;
    const references = new Map();
    const libraries = [...functionLibraries];
    const tables = functions === undefined ? [] : Array.isArray(functions) ? functions : [functions];
    for (const table of tables) {
      if (!table || typeof table !== 'object' || Array.isArray(table)) throw new Error('公共函数表无效。');
      const library = Object.create(null);
      const index = libraries.push(library) - 1;
      for (const [name, fn] of Object.entries(table)) {
        if (typeof fn !== 'function') throw new Error(`公共函数 ${name} 必须是函数。`);
        library[name] = Function.prototype.toString.call(fn);
        references.set(fn, { pureJS3DFunction: name, library: index });
      }
    }
    // A table index survives JSON storage; the live declaration carries its library for subtree exports.
    let pending = 0;
    const copy = JSON.parse(JSON.stringify(data, (key, value) => {
      if (typeof value !== 'function') return value;
      if (!references.has(value)) throw new Error(`函数 ${value.name || key} 未注册到 model.functions。`);
      pending++;
      return references.get(value);
    }));
    function bind(container, key) {
      let ref = container[key];
      if (typeof ref === 'string') {
        if (tables.length !== 1 || !Object.hasOwn(tables[0], ref)) throw new Error(`找不到公共函数 ${ref}。`);
        ref = { ...references.get(tables[0][ref]) };
      } else if (Number.isInteger(ref?.library) && ref.library >= functionLibraries.length) {
        pending--;
      }
      if (Number.isInteger(ref?.library)) ref.library = libraries[ref.library];
      resolveFunction(ref);
      container[key] = ref;
    }
    function program(target, key) {
      if (target?.[key] === undefined) return;
      if (target.source !== undefined) throw new Error(`${key} 和 source 不能同时声明。`);
      bind(target, key);
    }
    function bindFields(fields) {
      if (fields === undefined) return;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('参数绑定必须是对象。');
      for (const [key, value] of Object.entries(fields)) {
        if (value?.pureJS3DFunction !== undefined) bind(fields, key);
      }
    }
    for (const key of Object.keys(copy)) {
      if (!['object', 'materials', 'geometries'].includes(key)) {
        throw new Error(`不支持顶层字段 ${key}。请将贴图放在材质、绘制范围放在几何体、参数放在对象节点上。`);
      }
    }
    const materials = new Map();
    const geometries = new Map();
    for (const [resources, index] of [[copy.materials, materials], [copy.geometries, geometries]]) {
      if (!Array.isArray(resources)) throw new Error('第 4 版模型需要 materials 和 geometries 数组。');
      for (const resource of resources) {
        if (index === geometries && !['BufferGeometry', 'InstancedBufferGeometry'].includes(resource?.type)) {
          throw new Error('geometries 只存放缓冲几何体，基础形体请直接写在 Mesh.geometry 中。');
        }
        if (typeof resource?.uuid !== 'string' || !resource.uuid || index.has(resource.uuid)) {
          throw new Error('资源 UUID 缺失或重复。');
        }
        bindFields(resource.bindings);
        index.set(resource.uuid, resource);
      }
    }
    const maps = new Map();
    for (const material of materials.values()) {
      if (material.map !== undefined) {
        if (material.map?.type !== 'canvas' && !validTexture(material.map)) {
          throw new Error(`材质 ${material.uuid} 的 map 必须是 Canvas 声明或 Base64 图片。`);
        }
        program(material.map, 'draw');
        maps.set(material.uuid, material.map);
        delete material.map;
      }
    }
    function materialFor(id) {
      if (!materials.has(id)) throw new Error(`找不到材质 ${id}。`);
      return materials.get(id);
    }
    function visit(node) {
      const data = node.userData ??= {};
      if (['pureJS3DTexture', 'pureJS3DBoxFaceTextures', 'pureJS3DBoxFaceSingleMaterial',
        'pureJS3DMaterialBindings'].some(key => Object.hasOwn(data, key))) {
        throw new Error('不支持旧节点贴图，请使用 materials 中的 map 和 bindings。');
      }
      bindFields(data.pureJS3DExpressions);
      if (Object.keys(data.pureJS3DExpressions ?? {}).some(key => key.startsWith('geometry.'))) {
        throw new Error('几何参数绑定请写在 geometry.bindings 中。');
      }
      if (node.type === 'Mesh') {
        let geometry = node.geometry;
        if (typeof geometry === 'string') {
          geometry = geometries.get(node.geometry);
          if (!geometry) throw new Error(`找不到几何体 ${node.geometry}。`);
        } else {
          if (!geometry || !Object.hasOwn(primitives, geometry.type)) {
            throw new Error('Mesh.geometry 必须是基础形体声明或缓冲几何体 UUID。');
          }
          bindFields(geometry.bindings);
          // ObjectLoader needs a resource ID even when the public declaration is inline.
          geometry.uuid = host.THREE.MathUtils.generateUUID();
          copy.geometries.push(geometry);
          node.geometry = geometry.uuid;
        }
        for (const [key, expression] of Object.entries(geometry.bindings ?? {})) {
          (data.pureJS3DExpressions ??= {})[`geometry.${key}`] = expression;
        }
        const ids = Array.isArray(node.material) ? node.material : [node.material];
        if (!ids.length) throw new Error('材质列表不能为空。');
        const bindings = ids.map(id => materialFor(id).bindings ?? null);
        if (bindings.some(Boolean)) data.pureJS3DMaterialBindings = bindings;
        if (Array.isArray(node.material)) {
          const faces = ids.map(id => maps.get(id) ?? null);
          if (faces.some(face => face !== null)) data.pureJS3DBoxFaceTextures = faces;
          if (node.defaultMaterial !== undefined) {
            materialFor(node.defaultMaterial);
            if (maps.has(node.defaultMaterial)) data.pureJS3DTexture = maps.get(node.defaultMaterial);
            if (node.singleMaterial) {
              node.material = node.defaultMaterial;
              if (data.pureJS3DMaterialBindings) data.pureJS3DMaterialBindings = [bindings[0]];
            }
          }
        }
      } else if (node.material !== undefined) {
        materialFor(node.material);
        if (!maps.has(node.material)) throw new Error('组的默认材质必须声明 map。');
      }
      if (maps.has(node.material)) data.pureJS3DTexture = maps.get(node.material);
      if (node.type === 'Group') delete node.material;
      if (Array.isArray(data.pureJS3DAnimations)) {
        data.pureJS3DAnimations.forEach(animation => program(animation, 'compute'));
      }
      for (const child of node.children ?? []) visit(child);
    }
    visit(copy.object);
    if (pending) throw new Error('公共函数只能用于纹理 draw、动画 compute 或属性表达式。');
    return copy;
  }

  function packFunctions(model) {
    const libraries = new Map();
    const tables = [];
    function pack(reference) {
      const id = JSON.stringify(reference.library);
      if (!libraries.has(id)) {
        libraries.set(id, tables.length);
        tables.push(reference.library);
      }
      return { pureJS3DFunction: reference.pureJS3DFunction, library: libraries.get(id) };
    }
    // Snapshot userData is a shallow copy; never replace references on live materials or animations.
    function packTexture(texture) {
      return texture?.draw ? { ...texture, draw: pack(texture.draw) } : texture;
    }
    function packFields(fields) {
      return Object.fromEntries(Object.entries(fields)
        .map(([key, value]) => [key, typeof value === 'string' ? value : pack(value)]));
    }
    function visit({ userData, children }) {
      if (userData?.pureJS3DTexture) userData.pureJS3DTexture = packTexture(userData.pureJS3DTexture);
      if (userData?.pureJS3DBoxFaceTextures) {
        userData.pureJS3DBoxFaceTextures = userData.pureJS3DBoxFaceTextures.map(packTexture);
      }
      if (userData?.pureJS3DAnimations) {
        userData.pureJS3DAnimations = userData.pureJS3DAnimations.map(animation =>
          animation.compute ? { ...animation, compute: pack(animation.compute) } : animation);
      }
      if (userData?.pureJS3DExpressions) {
        userData.pureJS3DExpressions = packFields(userData.pureJS3DExpressions);
      }
      if (userData?.pureJS3DMaterialBindings) {
        userData.pureJS3DMaterialBindings = userData.pureJS3DMaterialBindings.map(fields => fields && packFields(fields));
      }
      for (const child of children ?? []) visit(child);
    }
    visit(model.object);
    if (tables.length) model.functionLibraries = tables;
    return model;
  }

  function readParams(group) {
    const data = group.userData.pureJS3DParameters;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        typeof data.id !== 'string' || !/^[A-Za-z_]\w*$/.test(data.id) ||
        !data.params || typeof data.params !== 'object' || Array.isArray(data.params)) {
      throw new Error('节点参数声明无效。');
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
      } else if (descriptor.type === 'string') {
        if (typeof descriptor.value !== 'string') throw new Error(`参数 ${key} 必须为字符串。`);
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

  const resolvedTextures = new WeakMap();

  function resolveTextureParams(definition, groups) {
    const { bindings = {}, params = {} } = definition;
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings) ||
        !params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('程序化纹理的参数和绑定必须是对象。');
    }
    const values = Object.assign(Object.create(null), params);
    for (const [key, path] of Object.entries(bindings)) {
      const match = typeof path === 'string' && /^groups\.([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(path);
      if (!/^[A-Za-z_]\w*$/.test(key) || !match || !Object.hasOwn(groups[match[1]] ?? {}, match[2])) {
        throw new Error(`程序化纹理 ${definition.name} 的参数绑定 ${key} 无效：${path}`);
      }
      values[key] = groups[match[1]][match[2]];
    }
    return values;
  }

  function textureParamsAt(object, definition) {
    const ancestors = [];
    for (let node = object; node; node = node.parent) ancestors.push(node);
    const groups = Object.create(null);
    for (const node of ancestors.reverse()) {
      if (node.userData.pureJS3DParameters === undefined) continue;
      const id = node.userData.pureJS3DParameters.id;
      if (Object.hasOwn(groups, id)) throw new Error(`祖先组的参数标识 ${id} 重复。`);
      groups[id] = readParams(node);
    }
    return resolveTextureParams(definition, groups);
  }

  function collect(root, changedGroup, overrides) {
    if (!root?.isObject3D) throw new Error('参数根对象无效。');
    const changes = [];
    let found = !changedGroup;
    const visit = (object, inherited) => {
      const groups = Object.assign(Object.create(null), inherited);
      if (object.userData.pureJS3DParameters !== undefined) {
        const values = readParams(object);
        const id = object.userData.pureJS3DParameters.id;
        if (Object.hasOwn(groups, id)) throw new Error(`祖先组的参数标识 ${id} 重复。`);
        if (object === changedGroup) {
          found = true;
          for (const [key, value] of Object.entries(overrides)) {
            const descriptor = object.userData.pureJS3DParameters.params[key];
            if (!Object.hasOwn(object.userData.pureJS3DParameters.params, key)) throw new Error(`节点参数 ${key} 不存在。`);
            validateValue(descriptor, value, key);
            values[key] = value;
          }
        }
        groups[id] = Object.freeze(values);
      }
      const scope = Object.freeze(groups);
      function calculate(source) {
        if (typeof source === 'string' && source.trim()) {
          return new Function('groups', `"use strict"; return (${source});`)(scope);
        }
        return resolveFunction(source)(scope);
      }
      const materialBindings = object.userData.pureJS3DMaterialBindings;
      if (materialBindings) {
        const current = Array.isArray(object.material) ? object.material : [object.material];
        const editedBases = new Map();
        const next = current.map((material, index) => {
          const fields = materialBindings[materialBindings.length === 1 ? 0 : index];
          if (!fields) return material;
          const base = baseMaterial(material);
          if (editedBases.has(base)) return editedBases.get(base);
          let edited = base;
          for (const [key, source] of Object.entries(fields)) {
            const value = calculate(source);
            const color = ['color', 'emissive'].includes(key) && base[key]?.isColor;
            const scalar = ['opacity', 'roughness', 'metalness', 'emissiveIntensity'].includes(key) &&
              typeof base[key] === 'number';
            if (color) {
              if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
                throw new Error(`材质参数 ${key} 必须为 #rrggbb 颜色。`);
              }
              if (base[key].getHexString() === value.slice(1).toLowerCase()) continue;
            } else if (!scalar || !Number.isFinite(value) || value < 0 || (key !== 'emissiveIntensity' && value > 1)) {
              throw new Error(`不支持的材质属性或无效值：${key}。`);
            } else if (base[key] === value) continue;
            if (edited === base) edited = base.clone();
            if (color) edited[key].set(value);
            else edited[key] = value;
          }
          if (edited === base) return material;
          editedBases.set(base, edited);
          return edited;
        });
        if (next.some((item, i) => item !== current[i])) {
          changes.push({ object, material: Array.isArray(object.material) ? next : next[0] });
        }
      }
      function bindTexture(definition, face) {
        if (definition?.type !== 'canvas' || definition.bindings === undefined) return;
        const values = resolveTextureParams(definition, groups);
        const previous = resolvedTextures.get(definition);
        if (previous && Object.keys(definition.bindings).every(key => previous[key] === values[key])) return;
        const texture = { ...definition };
        resolvedTextures.set(texture, values);
        if (externalMaps.has(definition)) {
          externalMaps.add(texture);
          canvasMaps.set(texture, canvasMap(definition));
        } else if (canvasMap(definition)) {
          drawCanvasTexture(texture);
        }
        changes.push({ object, texture, face });
      }
      bindTexture(object.userData.pureJS3DTexture);
      const faces = object.userData.pureJS3DBoxFaceTextures;
      if (Array.isArray(faces)) faces.forEach(bindTexture);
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
              (source?.pureJS3DFunction === undefined && (typeof source !== 'string' || !source.trim()))) {
            throw new Error(`不支持的属性表达式 ${property}。`);
          }
          if (match && !object.matrixAutoUpdate) throw new Error('手动更新矩阵的对象不能使用变换表达式。');
          const value = calculate(source);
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
    if (!found) throw new Error('节点不在参数作用范围中。');
    return changes;
  }

  function update(root, group, values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('参数值必须是对象。');
    const changes = collect(root, group, values);
    const count = commit(root, changes);
    for (const [key, value] of Object.entries(values)) {
      group.userData.pureJS3DParameters.params[key].value = value;
    }
    return count;
  }

  function apply(root) {
    return commit(root, collect(root, null, {}));
  }

  function commit(root, changes, refresh = true) {
    let refreshTextures = false;
    const original = new Map();
    for (const { object } of changes) {
      if (!original.has(object)) original.set(object, {
        material: object.material, geometry: object.geometry,
        texture: object.userData.pureJS3DTexture,
        faces: object.userData.pureJS3DBoxFaceTextures,
        position: object.position.clone(), rotation: object.rotation.clone(),
        scale: object.scale.clone(), matrix: object.matrix.clone(),
        matrixWorldNeedsUpdate: object.matrixWorldNeedsUpdate
      });
    }
    try {
      for (const { object, geometry, property, axis, value, texture, face, material } of changes) {
        if (material) {
          object.material = material;
          refreshTextures = true;
        } else if (texture) {
          if (face === undefined) object.userData.pureJS3DTexture = texture;
          else {
            const faces = object.userData.pureJS3DBoxFaceTextures.slice();
            faces[face] = texture;
            object.userData.pureJS3DBoxFaceTextures = faces;
          }
          if (canvasMap(texture)) refreshTextures = true;
        } else if (geometry) {
          object.geometry = geometry;
        } else {
          object[property][axis] = value;
          object.updateMatrix();
        }
      }
      if (refresh && refreshTextures) applyTextures(root);
    } catch (error) {
      for (const [object, state] of original) {
        object.material = state.material;
        object.geometry = state.geometry;
        if (state.texture === undefined) delete object.userData.pureJS3DTexture;
        else object.userData.pureJS3DTexture = state.texture;
        if (state.faces === undefined) delete object.userData.pureJS3DBoxFaceTextures;
        else object.userData.pureJS3DBoxFaceTextures = state.faces;
        object.position.copy(state.position);
        object.rotation.copy(state.rotation);
        object.scale.copy(state.scale);
        object.matrix.copy(state.matrix);
        object.matrixWorldNeedsUpdate = state.matrixWorldNeedsUpdate;
      }
      throw error;
    }
    return changes.length;
  }

  const overlays = new WeakMap();

  // Keys are the instance's cloned declarations, never the shared model or its serialized data.
  const canvasMaps = new WeakMap();
  const externalMaps = new WeakSet();

  function drawCanvasTexture(definition) {
    const { name, width = 512, height = 512, params = {}, source } = definition;
    const canvas = host.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(`无法创建程序化纹理 ${name} 的 2D 上下文。`);
    try {
      const draw = definition.draw === undefined
        ? new Function('ctx', 'width', 'height', 'p', `"use strict";\n${source}`) : resolveFunction(definition.draw);
      draw(ctx, width, height, JSON.parse(JSON.stringify(resolvedTextures.get(definition) ?? params)));
    } catch (error) {
      throw new Error(`程序化纹理 ${name} 绘制失败：${error?.message ?? String(error)}`, { cause: error });
    }
    const map = new host.THREE.CanvasTexture(canvas);
    map.colorSpace = host.THREE.SRGBColorSpace;
    canvasMaps.set(definition, map);
  }

  function prepareCanvasTextures(root, overrides = {}) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      throw new Error('textures 必须是按名称传入的纹理对象。');
    }
    const names = new Set();
    function prepare(definition) {
      if (definition?.type !== 'canvas' || canvasMaps.has(definition)) return;
      const { name, width = 512, height = 512, params = {}, source } = definition;
      if (typeof name !== 'string' || !/^[A-Za-z_]\w*$/.test(name) ||
          ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) ||
          !params || typeof params !== 'object' || Array.isArray(params) ||
          (definition.draw === undefined && (typeof source !== 'string' || !source.trim()))) {
        throw new Error('程序化纹理需要有效名称、1–4096 的整数尺寸、参数对象和绘图代码。');
      }
      names.add(name);
      if (Object.hasOwn(overrides, name)) {
        const texture = overrides[name];
        if (!texture?.isTexture) throw new Error(`程序化纹理 ${name} 必须传入 THREE.Texture。`);
        canvasMaps.set(definition, texture);
        externalMaps.add(definition);
        return;
      }
      drawCanvasTexture(definition);
    }
    root.traverse(({ userData }) => {
      prepare(userData.pureJS3DTexture);
      const faces = userData.pureJS3DBoxFaceTextures;
      if (Array.isArray(faces)) faces.forEach(prepare);
    });
    for (const name of Object.keys(overrides)) {
      if (!names.has(name)) throw new Error(`未找到程序化纹理 ${name}。`);
    }
  }

  function canvasMap(definition) {
    return canvasMaps.get(definition);
  }

  function validTexture(value) {
    return canvasMaps.has(value) || (typeof value === 'string' &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
  }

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
      if ((object === root || own !== undefined) && url !== undefined && !validTexture(url)) {
        throw new Error('贴图必须为程序化纹理或 PNG、JPEG、WebP 的 Base64 数据 URL。');
      }
      if (object.isMesh) {
        const faces = object.userData.pureJS3DBoxFaceTextures;
        if (faces !== undefined && (geometryInfo(object.geometry)?.type !== 'BoxGeometry' || !Array.isArray(faces) ||
            faces.length !== 6 || Array.from(faces).some(face => face !== null && !validTexture(face)))) {
          throw new Error('长方体六面贴图数据无效。');
        }
        const prepare = (material, faceURL, index = 0) => {
          const base = baseMaterial(material);
          const currentURL = faceURL ?? url;
          if (!currentURL || (faceURL == null && own === undefined && base.map)) return base;
          if (overlays.get(material)?.url === currentURL) return material;
          if (!object.geometry.getAttribute('uv') || !base.color?.isColor || !('map' in base)) {
            throw new Error(`“${object.name || object.type}”缺少 UV 或材质不支持颜色贴图。`);
          }
          const generated = canvasMap(currentURL);
          if (!generated && !textures.has(currentURL)) {
            const map = new host.THREE.TextureLoader().load(currentURL, undefined, undefined,
              () => console.error('贴图解码失败，请检查 Base64 图片数据。'));
            map.colorSpace = host.THREE.SRGBColorSpace;
            textures.set(currentURL, map);
          }
          const copy = base.clone();
          const bindings = object.userData.pureJS3DMaterialBindings;
          if (!bindings?.[bindings.length === 1 ? 0 : index]?.color) copy.color.set(0xffffff);
          copy.map = generated ?? textures.get(currentURL);
          overlays.set(copy, { base, url: currentURL });
          return copy;
        };
        if (faces) {
          const materials = Array.isArray(object.material) ? object.material : Array(6).fill(object.material);
          if (materials.length !== 6) throw new Error('长方体材质必须对应六个面。');
          const material = materials.map((item, index) => prepare(item, faces[index], index));
          if (!Array.isArray(object.material) || material.some((item, i) => item !== object.material[i])) {
            changes.push({ object, material, singleBoxMaterial: !Array.isArray(object.material) });
          }
        } else if (Array.isArray(object.material) && object.material.length &&
            (object.userData.pureJS3DBoxFaceSingleMaterial === true ||
              (object.userData.pureJS3DStandaloneBox === 1 &&
                object.material.every(item => baseMaterial(item) === baseMaterial(object.material[0]))))) {
          changes.push({ object, material: prepare(object.material[0]), clearSingleBoxMaterial: true });
        } else if (Array.isArray(object.material)) {
          const material = object.material.map((item, index) => prepare(item, null, index));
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
    if (url !== undefined && canvasMap(textureOwner(root)?.userData.pureJS3DTexture)) {
      throw new Error('程序化纹理只读，请在创建模型时通过 textures 覆盖。');
    }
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
    if (canvasMap(previous?.[index] ?? textureOwner(object)?.userData.pureJS3DTexture)) {
      throw new Error('程序化纹理只读，请在创建模型时通过 textures 覆盖。');
    }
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
    const data = modelData(model);
    const root = new THREE.ObjectLoader().parse(data);
    const ranges = new Map(data.geometries.map(geometry => [geometry.uuid, geometry.drawRange]));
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
    const descriptors = root.userData.pureJS3DParameters?.params;
    const initial = Object.entries(params).filter(([key]) =>
      key !== 'texture' && key !== 'textures' && descriptors && Object.hasOwn(descriptors, key));
    const initialChanges = collect(root, initial.length ? root : null, Object.fromEntries(initial));
    for (const [key, value] of initial) descriptors[key].value = value;
    commit(root, initialChanges, false);
    prepareCanvasTextures(root, params.textures);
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
    version: 4, textureBindingVersion: 1, readParams, update, apply, createModel, hasTransformExpressions,
    primitives, geometryInfo, geometryLimits, changeGeometry,
    readOrigin, setModelOrigin, textureOwner, baseMaterial, applyTextures, setTexture, setBoxFaceTexture,
    canvasMap, textureParamsAt,
    functionVersion: 1, resolveFunction, librarySource, packFunctions
  };
}

if (typeof window !== 'undefined') installPureJS3DGroups(window);
