function installPureJS3DAnimations(host) {
  if (host.PureJS3DAnimations) {
    if (host.PureJS3DAnimations.version !== 1) throw new Error('不兼容的动画播放器版本。');
    if (host.PureJS3DAnimations.functionVersion === 1) return;
  }

  const players = new WeakMap();
  function animationProgram(animation) {
    return animation.compute === undefined
      ? new Function('elapsed', 'p', animation.source)
      : host.PureJS3DGroups.resolveFunction(animation.compute);
  }

  function validate(animations) {
    if (!Array.isArray(animations)) throw new Error('动画数据必须是数组。');
    const names = new Set();
    return animations.map((animation) => {
      if (!animation || typeof animation.name !== 'string' || !animation.name.trim() ||
          names.has(animation.name) ||
          (animation.loop !== undefined && !['once', 'repeat', 'pingpong'].includes(animation.loop))) {
        throw new Error('动画名称、旧版播放方式或关键帧无效。');
      }
      names.add(animation.name);
      if (animation.type === 'parametric') {
        if ((animation.compute === undefined ? typeof animation.source !== 'string' || !animation.source.trim()
              : animation.source !== undefined) ||
            !animation.params || typeof animation.params !== 'object' || Array.isArray(animation.params) ||
            !animation.targets || typeof animation.targets !== 'object' || Array.isArray(animation.targets) ||
            !Object.keys(animation.targets).length ||
            (animation.duration !== undefined &&
              (!Number.isFinite(animation.duration) || animation.duration <= 0))) {
          throw new Error(`动画“${animation.name}”的参数、目标、函数或周期无效。`);
        }
        animationProgram(animation);
        const params = Object.fromEntries(Object.entries(animation.params).map(([key, descriptor]) => {
          if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor) ||
              (descriptor.label !== undefined && typeof descriptor.label !== 'string')) {
            throw new Error(`动画参数 ${key} 的描述无效。`);
          }
          if (descriptor.type === 'number') {
            if (!Number.isFinite(descriptor.value) ||
                (descriptor.min !== undefined && (!Number.isFinite(descriptor.min) || descriptor.value < descriptor.min)) ||
                (descriptor.max !== undefined && (!Number.isFinite(descriptor.max) || descriptor.value > descriptor.max)) ||
                (descriptor.step !== undefined && (!Number.isFinite(descriptor.step) || descriptor.step <= 0)) ||
                (descriptor.min !== undefined && descriptor.max !== undefined && descriptor.min > descriptor.max)) {
              throw new Error(`动画参数 ${key} 的数值定义无效。`);
            }
          } else if (descriptor.type !== 'boolean' || typeof descriptor.value !== 'boolean') {
            throw new Error(`动画参数 ${key} 必须为有效的 number 或 boolean。`);
          }
          const copy = { type: descriptor.type, value: descriptor.value };
          for (const field of descriptor.type === 'number' ? ['label', 'min', 'max', 'step'] : ['label']) {
            if (descriptor[field] !== undefined) copy[field] = descriptor[field];
          }
          return [key, copy];
        }));
        const targets = Object.fromEntries(Object.entries(animation.targets).map(([key, path]) => {
          if (!key || !Array.isArray(path) || !path.every((part) =>
            (typeof part === 'string' && part.length > 0) || (Number.isSafeInteger(part) && part >= 0))) {
            throw new Error(`动画目标 ${key} 必须是由部件名称或非负序号组成的路径数组。`);
          }
          return [key, [...path]];
        }));
        const result = { name: animation.name, type: 'parametric', params, targets };
        if (animation.compute !== undefined) result.compute = animation.compute;
        else result.source = animation.source;
        if (animation.duration !== undefined) result.duration = animation.duration;
        if (animation.loop !== undefined) result.loop = animation.loop;
        return result;
      }
      if ((animation.type !== undefined && animation.type !== 'keyframes') ||
          !Array.isArray(animation.keyframes) || animation.keyframes.length < 2) {
        throw new Error(`动画“${animation.name}”的类型或关键帧无效。`);
      }
      let previous = -1;
      const keyframes = animation.keyframes.map((frame, index) => {
        if (!frame || !Number.isFinite(frame.time) || frame.time <= previous ||
            (index === 0 && frame.time !== 0)) {
          throw new Error(`动画“${animation.name}”的关键帧时间必须从 0 开始并严格递增。`);
        }
        previous = frame.time;
        const result = { time: frame.time };
        for (const property of ['position', 'rotation', 'scale']) {
          if (!Array.isArray(frame[property]) || frame[property].length !== 3 ||
              !frame[property].every(Number.isFinite)) {
            throw new Error(`动画“${animation.name}”的 ${property} 必须是三个有限数字。`);
          }
          result[property] = [...frame[property]];
        }
        return result;
      });
      const result = { name: animation.name, keyframes };
      if (animation.type === 'keyframes') result.type = 'keyframes';
      if (animation.loop !== undefined) result.loop = animation.loop;
      return result;
    });
  }

  function withParamValues(animation, values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error('动画参数必须是对象。');
    }
    const params = { ...animation.params };
    for (const [key, value] of Object.entries(values)) {
      if (!Object.hasOwn(params, key)) throw new Error(`未知动画参数 ${key}。`);
      params[key] = { ...params[key], value };
    }
    return validate([{ ...animation, params }])[0];
  }

  function createPlayer(object) {
    if (!object?.isObject3D) throw new Error('动画目标必须是 Three.js 对象。');
    if (players.has(object)) return players.get(object);
    let active = null;
    let base = null;
    let elapsed = 0;
    let mode = null;
    let cycles = 0;
    let cyclePosition = null;
    let cycleScale = null;
    let firstRotation = null;
    let inverseFirstRotation = null;
    let cycleRotation = null;
    let parametric = null;
    let currentTime = 0;
    const rotationOf = (values) => new host.THREE.Quaternion().setFromEuler(new host.THREE.Euler(
      ...values.map((value) => host.THREE.MathUtils.degToRad(value)), 'XYZ'
    ));
    const rotationPower = (rotation, exponent) => {
      const length = Math.hypot(rotation.x, rotation.y, rotation.z);
      if (length === 0) return new host.THREE.Quaternion();
      const angle = (Math.atan2(length, rotation.w) * exponent) % (2 * Math.PI);
      const sine = Math.sin(angle);
      return new host.THREE.Quaternion(rotation.x / length * sine, rotation.y / length * sine,
        rotation.z / length * sine, Math.cos(angle));
    };
    const captureTarget = (target) => {
      const original = {
        position: target.position.clone(), quaternion: target.quaternion.clone(),
        scale: target.scale.clone(), matrix: target.matrix.clone()
      };
      const position = target.position.clone();
      const quaternion = target.quaternion.clone();
      const scale = target.scale.clone();
      if (!target.matrixAutoUpdate) {
        target.matrix.decompose(position, quaternion, scale);
        const recomposed = new host.THREE.Matrix4().compose(position, quaternion, scale);
        if (recomposed.elements.some((value, index) => !Number.isFinite(value) ||
            !Number.isFinite(target.matrix.elements[index]) ||
            Math.abs(value - target.matrix.elements[index]) >
              1e-6 * Math.max(1, Math.abs(target.matrix.elements[index])))) {
          throw new Error('动画目标的矩阵包含无法分解的变换。');
        }
      }
      return { object: target, position, quaternion, scale, original };
    };
    const restoreTarget = (target) => {
      target.object.position.copy(target.original.position);
      target.object.quaternion.copy(target.original.quaternion);
      target.object.scale.copy(target.original.scale);
      if (target.object.matrixAutoUpdate) target.object.updateMatrix();
      else target.object.matrix.copy(target.original.matrix);
      target.object.matrixWorldNeedsUpdate = true;
    };
    const resolveTargets = (animation) => {
      const used = new Set();
      return Object.fromEntries(Object.entries(animation.targets).map(([key, path]) => {
        let target = object;
        for (const part of path) {
          const matches = typeof part === 'number'
            ? (target.children[part] ? [target.children[part]] : [])
            : target.children.filter((child) => child.name === part);
          if (matches.length !== 1) throw new Error(`动画目标 ${key} 的部件“${part}”不存在或不唯一。`);
          target = matches[0];
        }
        if (used.has(target)) throw new Error(`动画目标 ${key} 与其他目标重复。`);
        used.add(target);
        return [key, captureTarget(target)];
      }));
    };
    const evaluateParametric = (time, values) => {
      const result = parametric.program(time, Object.freeze({ ...values }));
      if (result === undefined) return null;
      if (Object.prototype.toString.call(result) !== '[object Object]') {
        throw new Error('参数化动画必须返回目标变换对象或 undefined。');
      }
      for (const key of Object.keys(result)) {
        if (!Object.hasOwn(parametric.targets, key)) throw new Error(`动画返回了未知目标 ${key}。`);
      }
      return Object.fromEntries(Object.keys(parametric.targets).map((key) => {
        const value = Object.hasOwn(result, key) ? result[key] : {};
        if (Object.prototype.toString.call(value) !== '[object Object]' ||
            Object.keys(value).some((property) => !['position', 'rotation', 'scale'].includes(property))) {
          throw new Error(`动画目标 ${key} 的变换无效。`);
        }
        const pose = {};
        for (const property of ['position', 'rotation', 'scale']) {
          const vector = value[property] === undefined
            ? (property === 'scale' ? [1, 1, 1] : [0, 0, 0]) : value[property];
          if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite)) {
            throw new Error(`动画目标 ${key} 的 ${property} 必须是三个有限数字。`);
          }
          pose[property] = [...vector];
        }
        return [key, pose];
      }));
    };
    const applyParametric = (time, values) => {
      const poses = evaluateParametric(time, values);
      if (!poses) return;
      let first;
      let last;
      if (mode === 'accumulate') {
        first = evaluateParametric(0, values);
        last = evaluateParametric(active.duration, values);
        if (!first || !last) throw new Error('累积播放需要动画在周期首尾返回变换。');
      }
      const transforms = Object.entries(parametric.targets).map(([key, target]) => {
        const pose = poses[key];
        const position = target.position.clone().add(new host.THREE.Vector3(...pose.position));
        const rotation = rotationOf(pose.rotation);
        const scale = target.scale.clone().multiply(new host.THREE.Vector3(...pose.scale));
        if (mode === 'accumulate') {
          if (first[key].scale.some((value) => value === 0)) {
            throw new Error(`累积播放要求目标 ${key} 首帧各轴缩放不为零。`);
          }
          const difference = new host.THREE.Vector3(...last[key].position)
            .sub(new host.THREE.Vector3(...first[key].position));
          const ratio = new host.THREE.Vector3(...last[key].scale)
            .divide(new host.THREE.Vector3(...first[key].scale));
          if (!ratio.toArray().every(Number.isFinite) || ratio.toArray().some((value, index) =>
            value === 0 && last[key].scale[index] !== 0)) {
            throw new Error(`动画目标 ${key} 的累积缩放比例超出数值范围。`);
          }
          position.addScaledVector(difference, cycles);
          const initial = rotationOf(first[key].rotation);
          const inverse = initial.clone().invert();
          const delta = inverse.clone().multiply(rotationOf(last[key].rotation)).normalize();
          rotation.premultiply(inverse).premultiply(rotationPower(delta, cycles)).premultiply(initial);
          scale.multiply(new host.THREE.Vector3(ratio.x ** cycles, ratio.y ** cycles, ratio.z ** cycles));
        }
        rotation.premultiply(target.quaternion);
        if (![...position.toArray(), ...rotation.toArray(), ...scale.toArray()].every(Number.isFinite)) {
          throw new Error(`动画目标 ${key} 的变换超出数值范围。`);
        }
        return { target: target.object, position, rotation, scale };
      });
      for (const { target, position, rotation, scale } of transforms) {
        target.position.copy(position);
        target.quaternion.copy(rotation);
        target.scale.copy(scale);
        target.updateMatrix();
        target.matrixWorldNeedsUpdate = true;
      }
    };
    const apply = (time) => {
      const frames = active.keyframes;
      let index = 1;
      while (index < frames.length - 1 && time > frames[index].time) index++;
      const start = frames[index - 1];
      const end = frames[index];
      const t = Math.max(0, Math.min(1, (time - start.time) / (end.time - start.time)));
      const value = (property, axis) => start[property][axis] * (1 - t) + end[property][axis] * t;
      const position = base.position.clone().add(new host.THREE.Vector3(
        value('position', 0), value('position', 1), value('position', 2)
      ));
      const rotation = rotationOf([value('rotation', 0), value('rotation', 1), value('rotation', 2)]);
      const scale = base.scale.clone().multiply(new host.THREE.Vector3(
        value('scale', 0), value('scale', 1), value('scale', 2)
      ));
      if (mode === 'accumulate') {
        position.addScaledVector(cyclePosition, cycles);
        rotation.premultiply(inverseFirstRotation)
          .premultiply(rotationPower(cycleRotation, cycles))
          .premultiply(firstRotation);
        scale.multiply(new host.THREE.Vector3(
          cycleScale.x ** cycles, cycleScale.y ** cycles, cycleScale.z ** cycles
        ));
      }
      if (![...position.toArray(), ...rotation.toArray(), ...scale.toArray()].every(Number.isFinite)) {
        throw new Error('动画累积后的变换超出数值范围。');
      }
      object.position.copy(position);
      object.quaternion.copy(base.quaternion).multiply(rotation);
      object.scale.copy(scale);
      object.updateMatrix();
      object.matrixWorldNeedsUpdate = true;
    };
    const player = {
      get names() { return validate(object.userData.pureJS3DAnimations ?? []).map((item) => item.name); },
      get playing() { return active !== null; },
      get name() { return active?.name ?? null; },
      play(name, playbackMode, initialParams) {
        let animation = validate(object.userData.pureJS3DAnimations ?? []).find((item) => item.name === name);
        if (!animation) throw new Error(`找不到动画“${name}”。`);
        if (!host.THREE) throw new Error('播放动画需要 window.THREE。');
        if (initialParams !== undefined) {
          if (animation.type !== 'parametric') throw new Error('关键帧动画不支持动画参数。');
          animation = withParamValues(animation, initialParams);
        }
        const nextMode = playbackMode ?? animation.loop ?? 'once';
        if (!['once', 'repeat', 'pingpong', 'accumulate'].includes(nextMode)) {
          throw new Error(`不支持的动画播放方式“${nextMode}”。`);
        }
        if (animation.type === 'parametric') {
          if (animation.duration === undefined && nextMode !== 'once') {
            throw new Error('未设置周期的参数化动画只能持续播放，不能循环、往复或累积。');
          }
          if (nextMode === 'pingpong' && !Number.isFinite(animation.duration * 2)) {
            throw new Error(`动画“${name}”的往复周期过长。`);
          }
          player.stop();
          const targets = resolveTargets(animation);
          parametric = {
            targets,
            program: animationProgram(animation),
            values: Object.fromEntries(Object.entries(animation.params).map(([key, value]) => [key, value.value]))
          };
          active = animation;
          mode = nextMode;
          elapsed = 0;
          currentTime = 0;
          cycles = 0;
          try {
            applyParametric(0, parametric.values);
          } catch (error) {
            player.stop();
            throw error;
          }
          return;
        }
        const frames = animation.keyframes;
        const first = frames[0];
        const last = frames[frames.length - 1];
        if (nextMode === 'pingpong' && !Number.isFinite(last.time * 2)) {
          throw new Error(`动画“${name}”的往复周期过长。`);
        }
        if (nextMode === 'accumulate' && first.scale.some((value) => value === 0)) {
          throw new Error('累积播放要求首帧缩放比例的各轴均不为零。');
        }
        if (nextMode === 'accumulate' && first.scale.some((value, index) => {
          const ratio = last.scale[index] / value;
          return !Number.isFinite(ratio) || (ratio === 0 && last.scale[index] !== 0);
        })) {
          throw new Error('动画累积缩放比例超出数值范围。');
        }
        player.stop();
        base = captureTarget(object);
        active = animation;
        mode = nextMode;
        elapsed = 0;
        cycles = 0;
        if (mode === 'accumulate') {
          cyclePosition = new host.THREE.Vector3(...last.position).sub(new host.THREE.Vector3(...first.position));
          cycleScale = new host.THREE.Vector3(...last.scale).divide(new host.THREE.Vector3(...first.scale));
          firstRotation = rotationOf(first.rotation);
          inverseFirstRotation = firstRotation.clone().invert();
          cycleRotation = inverseFirstRotation.clone().multiply(rotationOf(last.rotation)).normalize();
        }
        try {
          apply(0);
        } catch (error) {
          player.stop();
          throw error;
        }
      },
      update(deltaSeconds) {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error('动画时间增量必须为非负有限数字。');
        if (!active) return;
        const duration = parametric ? active.duration : active.keyframes[active.keyframes.length - 1].time;
        let time;
        if (duration === undefined) {
          elapsed += deltaSeconds;
          if (!Number.isFinite(elapsed)) throw new Error('动画播放时间超出数值范围。');
          time = elapsed;
        } else if (mode === 'once') {
          elapsed = Math.min(elapsed + deltaSeconds, duration);
          time = elapsed;
        } else {
          const period = mode === 'pingpong' ? duration * 2 : duration;
          const increment = deltaSeconds % period;
          const crossed = elapsed >= period - increment;
          if (mode === 'accumulate') {
            const nextCycles = cycles + Math.floor(deltaSeconds / duration) + Number(crossed);
            if (!Number.isSafeInteger(nextCycles)) throw new Error('动画累积周期数超出数值范围。');
            cycles = nextCycles;
          }
          elapsed = crossed ? elapsed - (period - increment) : elapsed + increment;
          time = mode !== 'pingpong' || elapsed <= duration ? elapsed : period - elapsed;
        }
        currentTime = time;
        if (parametric) applyParametric(time, parametric.values);
        else apply(time);
      },
      setParams(values) {
        if (!parametric || !active) throw new Error('当前没有正在播放的参数化动画。');
        const validated = withParamValues(active, values);
        const nextValues = Object.fromEntries(Object.entries(validated.params).map(([key, item]) => [key, item.value]));
        applyParametric(currentTime, nextValues);
        active = validated;
        parametric.values = nextValues;
      },
      getBaseline(target) {
        if (parametric) {
          return Object.values(parametric.targets).find((entry) => entry.object === target)?.original ?? null;
        }
        return base?.object === target ? base.original : null;
      },
      stop() {
        if (parametric) for (const target of Object.values(parametric.targets)) restoreTarget(target);
        if (base) restoreTarget(base);
        base = null;
        parametric = null;
        active = null;
        mode = null;
        elapsed = 0;
        currentTime = 0;
        cycles = 0;
      }
    };
    players.set(object, player);
    return player;
  }

  host.PureJS3DAnimations = { version: 1, playbackModesVersion: 1, parametricVersion: 1, functionVersion: 1, validate, createPlayer };
}

installPureJS3DAnimations(window);
