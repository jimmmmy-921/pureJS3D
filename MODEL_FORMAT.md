# 模型 JS 文件格式规范

编辑器只接受声明式对象树。手写示例、标准版和独立版导出使用相同的 `model` 结构。参见 [嵌套参数组](./models/parameter-groups.js) 和 [BufferGeometry 茶壶](./models/teapot.js)。

**不兼容旧格式。** 不再加载构造模板、独立参数表、旧模型组记录或旧会话，也不会自动转换。迁移时将几何和材质写成资源表，用 `children` 描述层级，在组上声明参数，在对应节点声明表达式。不支持的生成逻辑需先转成静态几何数据。

## 1. 最小完整示例

使用普通 JS 脚本，保留 `window.Models`，每个文件仅注册一个 `create` 加大写字母开头的函数，后续可用英文字母、数字和下划线。不使用 `import`、`require` 或额外网络资源。编辑器已提供 Three.js 和运行时；外部加载顺序见[接入文档](./EXPORT_USAGE.md)。

```js
(function () {
  window.Models = window.Models || {};
  const model = {
    object: {
      uuid: 'root', type: 'Group', name: '示例组',
      userData: {
        pureJS3DGroup: 1,
        pureJS3DParameters: {
          id: 'outer',
          params: { width: { type: 'number', label: '间距', value: 2, min: 0, step: 0.1 } }
        }
      },
      children: [{
        uuid: 'box', type: 'Mesh', name: '方块',
        geometry: 'box-geometry', material: 'blue',
        userData: {
          pureJS3DShape: 1,
          pureJS3DExpressions: {
            'position.x': 'groups.outer.width / 2',
            'geometry.width': '1 + groups.outer.width / 2'
          }
        }
      }]
    },
    geometries: [{ uuid: 'box-geometry', type: 'BoxGeometry', width: 1, height: 1, depth: 1 }],
    materials: [{ uuid: 'blue', type: 'MeshStandardMaterial', color: 0x3b82f6 }]
  };
  window.Models.createExample = (params) => window.PureJS3DGroups.createModel(model, params);
})();
```

**仅加载可信 JS。** 文件、表达式和动画计算函数都在页面权限下执行，不是沙箱。声明数据本身须可 JSON 序列化。

## 2. 对象树与资源

- `object` 是唯一根节点。所有 Group 在 `userData` 标注 `pureJS3DGroup: 1`，所有 Mesh 标注 `pureJS3DShape: 1`。直接子节点写入 `children`。节点使用唯一 `uuid` 和可读 `name`。以 Y 轴向上，子节点的变换相对于父节点；导出使用 Three.js 的 16 项 `matrix`。
- `geometries`、`materials` 是 Three.js `ObjectLoader` 资源表，Mesh 通过 `geometry`、`material` 引用资源 UUID。一次调用内可共享资源；每次调用都会解析独立副本并更新标识，返回未挂载的根 Group 或 Mesh，不创建场景、相机或渲染器。
- 基础几何体使用对应类型和构造参数。编辑基础参数会重建该几何体。自定义网格使用 `type: 'BufferGeometry'`，`data.attributes` 中的 `position`、`normal`、`uv` 分别使用 `itemSize` 3、3、2，`type` 为 `Float32Array`，`array` 是扁平数字数组。索引网格在 `data.index` 中写入 `type`（如 `Uint16Array`）和 `array`。只有顶点数据时不提供基础尺寸编辑。
- 可选的 `drawRanges` 为 `[几何体 UUID, 起点, 数量]` 的数组，数量 `null` 表示绘制到末尾。其他资源如 `textures` 和 `images` 遵循 Three.js 序列化约定，不依赖外部文件。

## 3. 组参数与表达式

只有组可声明 `userData.pureJS3DParameters`。`id` 和参数名以英文字母或下划线开头，后续还可含数字。祖先链上组 ID 不可重复。每项参数包含 `type`、`value` 和可选的 `label`：

- `number`：有限数字，可选 `min`、`max` 和正数 `step`，默认值必须在范围内。
- `color`：`#rrggbb` 字符串。表达式可读取颜色，但不能直接绑定材质。

`userData.pureJS3DExpressions` 的键就是受控属性路径，无需另列只读字段。表达式通过 `groups.组ID.参数名` 读取自身及祖先组参数。编辑器禁止直接修改这些字段，仍可修改组上的自定义参数和其他未绑定字段。

- 变换：`position`、`rotation`（弧度）、`scale` 的 `x/y/z` 轴，结果必须是有限数字。手动更新矩阵的节点不能使用变换表达式。
- 基础几何参数：在 Mesh 上写 `geometry.构造参数名`，如 `geometry.width`、`geometry.radius`、`geometry.widthSegments`。仅接受当前几何类型已有的构造参数，范围与手动编辑相同；分段数必须为整数，`geometry.openEnded` 必须返回布尔值。无构造参数的自定义 BufferGeometry 和材质属性不支持绑定。

调用 `window.PureJS3DGroups.update(root, group, { width: 4 })` 更新参数，`root` 是整棵树的根，`group` 是参数所属组，可以是根本身。先验证全部表达式再更新，失败不提交。几何参数变化时只重建对应几何体，保留未绑定参数、节点变换、贴图和动画。

## 4. 导出和恢复

两种导出均注册 `window.Models.createModelGroup()`，返回所选根，不额外包装。只保留后代的局部变换，不导出根自身的位置、旋转、缩放及其变换表达式。单独导出形状不携带祖先参数；子组中仍引用外部参数的后代会使导出失败。会话只保存声明数据和编辑状态，不保存或重放模型注册脚本。

### 颜色贴图

组或 Mesh 可在 `userData.pureJS3DTexture` 声明 PNG、JPEG 或 WebP 的完整 Base64 数据 URL。子级优先使用自己的贴图，否则继承最近祖先的贴图；已有原始颜色贴图的材质不被祖先覆盖。需要 UV 和支持 `map`、`color` 的材质。调用时可用 `{ texture: url }` 替换根贴图，`{ texture: null }` 清除根贴图。单独导出子节点会固化继承的贴图。

长方体的逐面贴图保存在 `pureJS3DBoxFaceTextures` 六项数组中，顺序为 +X、-X、+Y、-Y、+Z、-Z，未设置的面为 `null`。单面贴图优先于本级或继承的整体贴图。每张图片都以 Base64 数据 URL 序列化；组内长方体也可编辑。材质需为单个材质或六项材质数组，且贴图目标需有 UV 并支持颜色贴图。运行时使用 `pureJS3DBoxFaceSingleMaterial` 标识原本使用单材质的长方体，以便移除所有逐面贴图后恢复原材质形式。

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

同一 `pureJS3DAnimations` 数组可同时包含关键帧动画和参数化动画。参数化动画不包含关键帧；它存储参数描述和自包含的计算函数体，由播放器按经过时间计算目标部件的相对变换：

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
