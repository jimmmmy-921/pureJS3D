# 模型 JS 文件格式规范

第 4 版模型只有四部分：`functions`（公共函数）、`materials`（材质及贴图）、`geometries`（缓冲几何体）、`object`（对象树、基础形体及节点参数）。没有顶层参数表、纹理表或图片表。手写示例、标准版和独立版使用同一结构。参见[嵌套参数组](./models/parameter-groups.js)、[程序化铭牌](./models/procedural-texture.js) 和 [BufferGeometry 茶壶](./models/teapot.js)。

**旧格式和旧会话不自动迁移。** 从第 3 版迁移时，把基础形体从 `geometries` 移到每个引用它的 Mesh 的 `geometry` 字段，去掉几何体 UUID，保留构造参数、`bindings` 和 `drawRange`。缓冲几何体仍通过 UUID 引用。自定义参数留在使用它的节点，不要为此增加包装组。重新生成旧独立版，不要混用两代运行时。

## 1. 最小完整示例

使用普通 JS 脚本，保留 `window.Models`，每个文件仅注册一个 `create` 加大写字母开头的函数，后续可用英文字母、数字和下划线。不使用 `import`、`require` 或额外网络资源。编辑器已提供 Three.js 和运行时；外部加载顺序见[接入文档](./EXPORT_USAGE.md)。

```js
{
  const model = {
    functions: {},
    materials: [{
      uuid: 'paint', type: 'MeshStandardMaterial',
      bindings: { color: 'groups.outer.tint' }
    }],
    geometries: [],
    object: {
      uuid: 'root', type: 'Group', name: '示例组',
      userData: {
        pureJS3DGroup: 1,
        pureJS3DParameters: {
          id: 'outer',
          params: {
            width: { type: 'number', label: '间距', value: 2, min: 0, step: 0.1 },
            tint: { type: 'color', label: '颜色', value: '#3b82f6' }
          }
        }
      },
      children: [{
        uuid: 'box', type: 'Mesh', name: '方块',
        geometry: {
          type: 'BoxGeometry', width: 1, height: 1, depth: 1,
          bindings: { width: '1 + groups.outer.width / 2' }
        },
        material: 'paint',
        userData: {
          pureJS3DShape: 1,
          pureJS3DExpressions: {
            'position.x': 'groups.outer.width / 2'
          }
        }
      }]
    }
  };

  window.Models ??= {};
  window.Models.createExample = (params) =>
    window.PureJS3DGroups.createModel(model, params);
}
```

**仅加载可信 JS。** 文件、公共函数、表达式和动画计算代码都在页面权限下执行，不是沙箱。

### 公共函数

绘图和动画函数可以直接写在 `model.functions` 内，单个函数表时通过名称引用。运行时会为同表函数重建共享作用域，因此绘图函数能直接调用 `fillBackground(...)`。这不是普通 JS 对象自带的行为，应通过模型工厂执行。完整示例见 [procedural-texture.js](./models/procedural-texture.js)。

```js
const model = {
  functions: {
    fillBackground: (ctx, width, height, p) => {
      ctx.fillStyle = p.background;
      ctx.fillRect(0, 0, width, height);
    },
    drawLabel: (ctx, width, height, p) => {
      fillBackground(ctx, width, height, p);
      ctx.fillStyle = '#fff';
      ctx.fillText(p.title, 12, height / 2);
    }
  },
  materials: [{
    uuid: 'label', type: 'MeshStandardMaterial',
    map: {
      type: 'canvas', name: 'label', width: 512, height: 256,
      params: { background: '#167354', title: '设备 A01' },
      draw: 'drawLabel'
    }
  }],
  // 其余字段同上
};
```

| 使用位置 | 声明示例 | 兼容写法 |
| --- | --- | --- |
| Canvas 纹理（包括单面） | `draw: 'drawLabel'` | `draw: drawLabel` 函数引用或 `source` 函数体字符串 |
| 参数化动画 | `compute: move` | `compute: 'move'` 或 `source` 函数体字符串 |
| 节点 `pureJS3DExpressions` | `{ 'position.x': halfWidth }` | `{ 'position.x': 'groups.outer.width / 2' }` |
| 几何体或材质 `bindings` | `{ width: halfWidth }` | `{ width: 'groups.outer.width / 2' }` |

- `draw`、`compute` 与各自的 `source` 二选一。属性计算函数接收只读的 `groups`，返回值遵循该属性原有的类型和范围限制。属性值写字符串时仍按表达式求值，不按函数名查找。
- 使用普通同步函数或同步箭头函数，键名用合法的英文 JS 标识符。不要使用对象方法简写、绑定函数、原生函数、异步函数或生成器。辅助函数按表中名称互相调用，不受定义顺序影响；函数必须自包含，不能捕获外部局部变量、依赖 `this` 或访问模型文件中的其他对象，可变数据通过 `p` 或 `groups` 传入。自由变量缺失可能仅在对应函数实际执行时报错，不能依赖静态检查发现所有错误。
- 编辑器用函数源码和引用保存会话，回载时在独立作用域重建。两版 JS 导出均按引用保留整张函数表（含辅助函数），相同表只输出一次，不分析函数体以裁剪未用辅助函数。不同模型成组时可生成多个隔离的表，避免同名冲突。单独导出部件时也会携带其引用的函数表。
- 不要手写内部快照字段 `functionLibraries`、`pureJS3DFunction`。函数源码通过 `Function.prototype.toString` 提取并动态编译，运行环境需允许 `new Function`；不要让打包工具重命名函数依赖或把辅助函数移到表外。

## 2. 对象树与资源

- `object` 是唯一根节点。所有 Group 在 `userData` 标注 `pureJS3DGroup: 1`，所有 Mesh 标注 `pureJS3DShape: 1`。直接子节点写入 `children`。节点使用唯一 `uuid` 和可读 `name`。以 Y 轴向上，子节点的变换相对于父节点；导出使用 Three.js 的 16 项 `matrix`。自动更新矩阵的节点可省略单位矩阵。两版导出省略默认 `layers`、默认 `up`、空动画与空绘制范围，以及对象和几何体的生成器元数据。
- `Mesh.geometry` 有两种写法。编辑器支持的 14 种基础形体直接写对象，例如 `geometry: { type: 'SphereGeometry', radius: 0.5 }`，不需要几何体 UUID。需要保留顶点数据时，写 `geometry: 'body-mesh'`，在 `geometries` 中提供对应 UUID 的 `BufferGeometry` 或 `InstancedBufferGeometry`。多个节点可共用同一个缓冲几何体。没有缓冲几何体时保留 `geometries: []`。
- `Mesh.material` 仍引用材质 UUID。运行时将内联几何体、贴图和绑定转换为 Three.js 对象，不能直接将模型交给 `ObjectLoader`。每次调用返回未挂载的独立 Group 或 Mesh，不创建场景、相机或渲染器。
- 基础几何体使用对应类型和构造参数。编辑基础参数会重建该几何体。自定义网格使用 `type: 'BufferGeometry'`，`data.attributes` 中的 `position`、`normal`、`uv` 分别使用 `itemSize` 3、3、2，`type` 为 `Float32Array`，`array` 是扁平数字数组。索引网格在 `data.index` 中写入 `type`（如 `Uint16Array`）和 `array`。只有顶点数据时不提供基础尺寸编辑。
- 在相应几何体上写可选的 `drawRange: [起点, 数量]`，数量 `null` 表示绘制到末尾。

## 3. 节点参数与表达式

Group 和 Mesh 都可在自己的 `userData.pureJS3DParameters` 声明参数。只供一个部件使用的参数放在该部件上，多个部件共享时放在已有的共同祖先上。`id` 和参数名以英文字母或下划线开头，后续还可含数字。祖先链上 ID 不可重复，兄弟节点可使用相同 ID。每项参数包含 `type`、`value` 和可选的 `label`：

- `number`：有限数字，可选 `min`、`max` 和正数 `step`，默认值必须在范围内。
- `color`：`#rrggbb` 字符串，可用于材质颜色或绘图输入。
- `string`：文本字符串，可为空。例如 `{ type: 'string', label: '铭牌文字', value: '设备 A01' }`。

所有自定义参数都可在所属节点的「参数」页编辑，即使它们被只读纹理引用。调用工厂时可按根节点参数名传入初值，如 `createDevice({ title: '设备 B02' })`。`texture` 和 `textures` 为贴图接口保留名。

公共计算函数和表达式通过 `groups.节点ID.参数名` 读取当前节点和祖先参数。`groups` 是求值时提供的作用域，不是模型中的独立分组。资源按引用它的节点分别求值，共用声明不会串改其他节点。编辑器锁定被绑定的目标字段，而不是自定义参数。

- 变换、几何体及材质属性绑定以所属 Mesh 或 Group 和其祖先为作用域。多个 Mesh 引用同一材质声明时，材质属性绑定分别按每个 Mesh 的作用域计算，运行时可生成独立材质实例。
- 程序化贴图绑定按直接引用该贴图的节点求值：Mesh 贴图使用该 Mesh 及祖先参数；Group 默认贴图使用该 Group 及祖先参数，后代只继承计算后的贴图，不按后代参数重新计算。六面贴图按所属 Mesh 求值。
- 节点 `userData.pureJS3DExpressions`：绑定 `position`、`rotation`（弧度）、`scale` 的 `x/y/z` 轴，结果必须是有限数字。手动更新矩阵的节点不能使用变换表达式。
- `Mesh.geometry.bindings`：键是当前类型的构造参数名，例如 `width`、`radius`、`widthSegments`。范围与手动编辑相同；分段数必须为整数，`openEnded` 必须返回布尔值。若修改原点等操作改变了顶点，导出会保留实际缓冲数据和基础形体参数，以免丢失修改。无构造参数的 BufferGeometry 不支持尺寸绑定。
- `materials[].bindings`：按材质类型支持 `color`、`emissive`（`#rrggbb`）、`roughness`、`metalness`、`opacity`（0–1）和 `emissiveIntensity`（非负）。要显示透明效果，材质同时设 `transparent: true`。显式绑定的 `color` 会与贴图相乘。
- `materials[].map.bindings`：将节点参数传给绘图函数，见下文。

调用 `window.PureJS3DGroups.update(root, node, { width: 4 })` 更新参数，`root` 是整棵树的根，`node` 是参数所属节点，可以是根本身。先计算并验证绑定，再提交参数、变换、几何体、材质和纹理；同步求值、绘图或贴图应用失败时恢复更新前的状态。此保证不包含用户代码对外部环境的副作用或图片异步解码错误。几何参数变化时只重建对应几何体，保留未绑定参数、节点变换、贴图和动画。参数更新会触发必要的重绘，不支持在已有实例上热替换 JS 函数源码。

## 4. 导出和恢复

两种导出均注册 `window.Models.createModelGroup()`，返回所选根，不额外包装。只保留后代的局部变换，不导出根自身的位置、旋转、缩放及其变换表达式。单独导出形状不携带祖先参数；子组中仍引用外部参数的后代会使导出失败。会话只保存声明数据和编辑状态，不保存或重放模型注册脚本。

### 颜色贴图

在 `materials[].map` 直接写 PNG、JPEG 或 WebP 的完整 Base64 数据 URL，或下文的 Canvas 对象。需要 UV 和支持 `map`、`color` 的材质。组可用 `material` 引用带 `map` 的默认材质，仅其贴图向下继承。子级优先使用自己的贴图，否则继承最近祖先的贴图。普通图片可用 `{ texture: url }` 替换根贴图，`{ texture: null }` 清除根贴图。

长方体的 `material` 可为一个材质 UUID，或按 +X、-X、+Y、-Y、+Z、-Z 排列的六个材质 UUID，例如 `['paint','paint','paint','paint','label','paint']`。单面材质的 `map` 优先于整体贴图。导出时可附带 `defaultMaterial` 引用保留整体贴图，`singleMaterial: true` 表示移除逐面贴图后恢复原单材质。

### 程序化纹理

以下对象是材质的 `map` 字段值。完整示例见 [procedural-texture.js](./models/procedural-texture.js)。

```js
{
  type: 'canvas', name: 'label', width: 512, height: 256,
  params: { background: '#167354' },
  bindings: { text: 'groups.device.title' },
  source: `
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.text, width / 2, height / 2);
  `
}
```

- `name` 是外部覆盖名，以英文字母或下划线开头，后续可含数字。同名声明会被一起覆盖；需要独立替换时请使用不同名称。`width`、`height` 各默认 512，取 1–4096 的整数像素。
- **将变量而非绘图程序开放为自定义参数。** 将文字、颜色、字号等需要用户调整的值声明在所属节点或祖先的 `pureJS3DParameters` 中，绘图逻辑优先使用[公共函数](#公共函数) `draw(ctx, width, height, p)`，也可用上例的 `source`。上例要求节点声明 `pureJS3DParameters: { id: 'device', params: { title: { type: 'string', label: '铭牌文字', value: '设备 A01' } } }`。
- `params` 提供固定绘图值，默认 `{}`。可选的 `bindings` 将绘图变量映射到 `groups.组ID.参数名`，只接受直接路径，不执行表达式。绑定值优先于 `params` 同名值，其他固定值不变；路径或参数不存在时报错，不回退默认值。计算结果保存在运行时，不写回 `params`，绘图函数收到合并后的独立副本。`source` 是非空同步函数体，接收 `ctx`（Canvas 2D 上下文）、`width`、`height`、`p`。只在提供的画布上绘制，不依赖闭包、网络、异步加载或逐帧更新。
- 创建实例或绑定值改变时绘制，生成 sRGB `THREE.CanvasTexture` 用于 `material.map`。绘制失败时不提交此次参数修改。继承、UV、原材质与单面优先级同普通贴图。要让多个部件共用纹理，可在共同祖先上声明。
- 纹理本身只读，不能上传覆盖或移除。会话和两版完整导出保存原始 `params` 和绑定，不保存计算结果、画布像素或外部传入的对象。单独导出形状或带继承贴图的子组时，脱离祖先的绑定改为当前计算值，本节点可用的绑定仍保留。子组内部仍引用外部组参数时需导出完整组。旧版会话中已被覆盖的原始 `params` 无法自动找回；要恢复默认值需重新加载原始模型。外部覆盖见[接入文档](./EXPORT_USAGE.md#按名称覆盖程序化纹理)。
- 绘图代码由 `new Function` 编译，加载与会话恢复时会以页面权限执行，**不是沙箱，只加载可信代码**。运行环境需支持 Canvas 2D 及动态函数编译。

### 刚体动画

模型、模型组或内部部件的 `userData.pureJS3DAnimations` 是可选的动画数组；缺省表示无动画。每个动画名称在该对象内唯一：

```js
group.userData.pureJS3DAnimations = [{
  name: '移动并旋转',
  keyframes: [
    { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { time: 2, position: [3, 0, 0], rotation: [0, 360, 0], scale: [1, 1, 1] }
  ]
}];
```

每个动画至少两个关键帧，`time` 为从 0 开始严格递增的有限秒数，三个向量均为三个有限数字。位置向量加到播放开始时相对于父级的位置；旋转为度数，按 XYZ 欧拉角转换后右乘播放前的四元数；缩放逐轴乘以播放前的缩放。帧间数值线性插值，旋转角度可超过 360°。手工编写模型时应为每次创建的对象提供独立数组；编辑器导入时会校验并复制。

播放方式由调用 `play(name, mode)` 时决定，不属于新动画定义：`once` 单次、`repeat` 循环、`pingpong` 往复、`accumulate` 累积循环。累积播放每周期将首尾位置差相加、首尾旋转差按四元数复合、首尾缩放比逐轴相乘，首帧各轴缩放必须非零。所有模式停止时恢复播放前的变换。未指定模式时，新动画默认 `once`；旧动画保留的 `loop` 作为兼容默认值，显式传入的模式优先。

参数变化和导出保留各节点的动画。预览姿态不写入导出。若关闭自动矩阵更新，矩阵必须能无损分解为位置、旋转和缩放。

### 参数化动画

同一 `pureJS3DAnimations` 数组可同时包含关键帧动画和参数化动画。参数化动画不包含关键帧；播放器按经过时间计算目标部件的相对变换。优先使用[公共函数](#公共函数) `compute(elapsed, p)`，参数与返回值同下面的兼容写法 `source`：

```js
group.userData.pureJS3DAnimations = [{
  name: '参数摆动',
  type: 'parametric',
  duration: 2, // 可选；不提供时持续播放直到停止
  targets: { arm: ['Arm'] }, // 每段为直接子对象名称或子对象序号；[] 表示动画所属对象
  params: {
    amplitude: { type: 'number', value: 30, label: '幅度（度）', min: 0, max: 90, step: 1 },
    freq: { type: 'number', value: Math.PI, label: '频率（弧度/秒）' },
    phase: { type: 'number', value: 0, label: '相位（弧度）' },
    enabled: { type: 'boolean', value: true, label: '启用' }
  },
  source: `
    if (!p.enabled) return;
    return { arm: { rotation: [0, 0, Math.sin(elapsed * p.freq + p.phase) * p.amplitude] } };
  `
}];
```

- `params` 的 `number` 参数使用有限数字，可选 `label`、`min`、`max`、`step`；`boolean` 使用布尔值，可选 `label`。编辑器在动画面板展示这些字段，不展示函数体或关键帧。参数提交立即应用，支持撤销/重做和导出。
- `targets` 从动画所在节点按直接子节点的精确名称或从 0 开始的序号逐层定位。名称在同级中必须唯一；重排子节点后需同步调整序号路径。
- `source` 是 `function (elapsed, p) { ... }` 的函数体字符串，必须自包含、同步且无副作用，不引用模型脚本闭包或直接修改对象。`elapsed` 单位为秒，`p` 是参数裸值。返回以目标别名为键的对象，每个值可包含 `position`、`rotation`、`scale` 三维数组；省略的目标或分量使用零位移、零旋转、单位缩放。旋转使用度数和 XYZ 欧拉角。返回 `undefined` 时保持当前姿态，时间继续前进。
- 这些值相对于**各目标播放前的局部变换**；位置沿目标父级坐标轴相加，旋转四元数右乘，缩放逐轴相乘。停止播放恢复所有目标原状态。实时修改参数会用当前时间重新计算，可能使姿态跳变；若需匀速旋转，可用 `elapsed * p.speed`（速度以度/秒计）。
- `duration` 如提供，必须是大于 0 的有限秒数，支持四种播放方式；累积播放使用函数在 0 和 `duration` 的输出计算每周期变换差。无 `duration` 时持续播放，不能选择循环、往复或累积。模型函数每次应创建独立的动画数据。
- 播放器会使用 `new Function` 编译 `source`；这与模型脚本一样以页面权限执行，**不是沙箱，只加载可信 JS**。播放期间不要修改目标对象的变换或层级。

### 原点

「基础信息」中的「修改原点」按当前对象局部坐标接收相对偏移；确认后补偿根位置及直接子对象的位置，保持内容的世界变换不变。组内对象的面板位置随父组原点变更而更新为新的相对坐标。

`userData.pureJS3DOrigin` 是编辑器保留字段，表示相对于原始模型内容的累计局部原点偏移，格式为三个有限数字组成的数组；缺省为 `[0, 0, 0]`。普通模型不要手动设置该字段。它记录已应用的内部偏移，加载快照时不可再次平移。

包含变换表达式的组暂不支持修改原点。导出及恢复保留已补偿的局部变换。
