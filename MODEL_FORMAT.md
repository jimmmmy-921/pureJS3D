# 模型 JS 文件格式规范

本文描述当前编辑器支持的模型脚本格式。完整示例见 [models/model.js](./models/model.js)、[models/conveyor.js](./models/conveyor.js) 和 [models/animation-demo.js](./models/animation-demo.js)。

## 术语

模型是可独立编辑的内容，模型函数是其 JS 定义，负责基础几何内容的尺寸、内部位置及参数等信息。模型组是由 Group 组织的模型集合，可嵌套。单个模型也使用 `THREE.Group` 作为根容器，不意味着内部每个 Mesh 都是独立模型。模型和模型组可附带刚体动画；骨骼动画尚未实现。

模型导出不包含实例的位置、旋转、缩放；组导出包含模型相对于父组的这些变换。几何尺寸或内部位置参数属于模型定义，不是实例的根变换。

## 1. 脚本要求

- 使用自包含的普通 `.js` 脚本，不使用 `import`、`export` 或 `require`。编辑器通过文件选择器读取文件，再以 Blob URL 动态注入脚本。
- 使用编辑器提供的 `window.THREE`，不要加载另一份 Three.js。不可依赖编辑器未提供的全局对象。
- 保留已有的 `window.Models`，不要直接将其覆盖为空对象。建议用立即执行函数包裹脚本，避免顶层变量与其他模型冲突。
- 当前不支持相对于所选模型文件加载其他脚本或贴图。离线运行时，模型也不得依赖网络资源。
- **只加载可信脚本**：模型 JS 以页面权限执行，不是沙箱，文件选择器的类型过滤不保证安全。

## 2. 模型函数

每个文件必须在 `window.Models` 上**新增或更新且仅新增或更新一个**模型函数（组导出文件提供模型组函数）：

```js
window.Models.createCube = function (params = {}) {
  const THREE = window.THREE;
  const group = new THREE.Group();
  // 创建模型并加入 group
  return group;
};
```

- 名称须符合 `create[A-Z]\w*`：以 `create` 开头，紧接大写英文字母，其后可使用英文字母、数字和下划线，例如 `createCube`、`createSphere`。
- 每次调用必须**同步返回一个新的、尚未挂载到父对象的 `THREE.Group`**。不能返回 Promise、Scene、Mesh 或已经存在的 Group，也不能在返回前将 Group 添加到其他父对象。
- 编辑器会给根 Group 添加实例 ID 和显示名称、设置场景中的位置，并负责将其加入场景。可设置 `group.name` 作为显示名称；编辑器会追加实例 ID。
- Group 内可以包含 Mesh 和嵌套 Group；要能在视口中点击选中，模型应包含可被射线拾取的 Mesh。
- 模型自身只负责创建模型内容，不应创建或替换编辑器的场景、相机、渲染器及画布。模型建议以自身原点为摆放基准，Y 轴向上；每次通过按钮加载时，根 Group 会放在场景原点。
- 不同模型使用不同模型函数名可以共存。重复加载同名模型函数会更新注册表并添加新实例，已创建的实例继续使用创建时的模型函数和参数定义。
- `userData.pureJS3DGroup` 和 `userData.pureJS3DModel` 保留给编辑器的组导出格式，普通模型不要使用这些字段。旧版的 `pureJS3DScene` 和 `pureJS3DElement` 也作为兼容字段保留。

## 3. 参数定义

参数描述对象是可选的；没有参数描述的模型仍可加载，但参数面板无可编辑项。

对于 `createXxx`，对应的描述对象名称是 `xxxParams`：去掉 `create`，将剩余名称的首字母转为小写，再加 `Params`。例如 `createSphere` 对应 `sphereParams`。

```js
window.Models.sphereParams = {
  radius: { type: 'number', value: 1.2, label: '半径', min: 0.1, step: 0.1 },
  color: { type: 'color', value: '#888888', label: '颜色' }
};
```

| 字段 | 要求 |
| --- | --- |
| `type` | 必填，仅支持 `number` 或 `color`。 |
| `value` | 必填，参数默认值。`number` 为有限数字；`color` 为 `#rrggbb` 格式的字符串。 |
| `label` | 可选，面板中的显示名称；未提供时使用参数名。 |
| `min`、`max` | 仅用于 `number`，可选，必须为有限数字；默认值必须处于指定范围内。 |
| `step` | 仅用于 `number`，可选，必须为大于 0 的有限数字；不指定时允许任意步长。 |

数值输入受 `min`、`max`、`step` 的表单校验约束；无效值不会应用到模型。面板传给模型函数的是裸值，例如 `{ radius: 1.2, color: '#888888' }`。模型函数应同时兼容裸值和带 `value` 的描述符，并在无参数调用时使用默认值。

## 4. 可导出模板

要支持导出，还需要在 `window.Models` 上提供对应的构造模板。例如 `createCube` 对应 `cubeTemplate`；命名规则与参数描述相同，但使用 `Template` 后缀。模板是**完整模型函数体**的字符串，包含创建 Group、构造模型并返回 Group 的逻辑。

- 用 `{{参数名}}` 表示参数值，参数名须与 `cubeParams` 中的键一致，只能使用英文字母、数字和下划线；占位符中不能有空格。不要将占位符放在引号、注释或非参数位置。
- 模板必须自包含：通过 `window.THREE` 获取 Three.js，不引用文件闭包里的变量、其他项目的全局对象或额外脚本。所有影响模型的可变参数都应通过占位符引用。
- 模型函数本身也必须从**同一份模板**构造，不能另写一份可能与模板不一致的模型逻辑。编辑器无法自动判断普通模型函数的闭包依赖，也无法安全地为旧脚本推断模板。
- 加载时提供新的模板字符串；重新加载同名模型函数但不提供模板时，不会沿用旧模板。缺少模板的模型仍可加载，但点击导出会提示错误。

模型导出时，将占位符替换为读取参数并回退到实例当前值的表达式，同时写入参数描述和原始模板，以便再次导入、编辑和导出。只有选中实例的模型定义被导出，实例变换（位置、旋转、缩放）、其他模型和 Three.js 库均不包含在内。

## 5. 完整示例

```js
(function () {
  window.Models = window.Models || {};

  const defaults = {
    size: { type: 'number', value: 1, label: '尺寸', min: 0.1, step: 0.1 },
    color: { type: 'color', value: '#3b82f6', label: '颜色' }
  };
  window.Models.cubeParams = defaults;

  const template = `
    const THREE = window.THREE;
    const size = {{size}};
    const color = {{color}};
    const group = new THREE.Group();
    group.name = 'Cube';
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      new THREE.MeshStandardMaterial({ color })
    );
    cube.position.y = size / 2;
    group.add(cube);
    return group;
  `;
  window.Models.cubeTemplate = template;

  const build = new Function('p', template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const property = JSON.stringify(key);
    return `(p[${property}]?.value ?? p[${property}] ?? ${JSON.stringify(defaults[key].value)})`;
  }));
  window.Models.createCube = function (params = {}) {
    return build(params || {});
  };
})();
```

将文件放入 [models](./models/) 或其他可访问的位置，在编辑器中点击「加载模型」并选择该文件。模型文件名不决定模型函数名和参数名。

## 6. 参数更新与实例

- 每次创建实例时，编辑器复制该模型函数参数描述中的默认裸值；同类型的不同实例可持有不同参数。
- 选中实例并提交参数后，编辑器使用该实例创建时的模型函数和新参数生成新的 Group，替换旧 Group，保留实例的名称、ID、位置、旋转、缩放和选中状态。
- 成组使用独立的模型组容器，不改变模型内部结构。模型可位于任意深度的嵌套模型组内；位置、旋转和缩放均相对于直接父级，参数重建保留父级、相对变换及兄弟顺序。组变换不修改子模型的参数。
- 更新失败时会提示错误，保留原参数和原模型。重建后应重新读取实例的 `object3D` 和 `position`，不要继续使用旧对象引用。
- 替换或移除的几何体、材质和材质直接引用的纹理会保留供撤销使用，直到不再被场景或历史记录使用才释放；模型脚本应妥善管理其他自行创建的资源。
- 参数修改调用模型函数重建对象；导出 JS 是单独的操作。实例不会跨页面刷新保存，导出的 JS 则可作为模型脚本重新加载。以前导出的固化版仍可加载，但没有参数描述或模板，不能再次导出单个模型。
- 组导出将各模型外观快照、参数描述、当前参数、模板和相对变换一起保存在 `createModelGroup()` 返回的模型组中。重新加载后可选中组内模型并独立修改参数及相对变换，嵌套模型组可再次导出。带参数模型缺少有效模板时无法进行组导出；没有参数及模板的模型作为无参数快照保留。旧版模型组快照没有独立模型信息，无法恢复各模型的参数；加载及限制见[导出接入文档](./EXPORT_USAGE.md)。
- 层级列表区分模型和模型组；模型内部未注册为独立模型的 Group、Mesh 不单独出现在列表中。多选后可成组，选中模型组后可以整体变换。跨父组成组需要相对矩阵能无损分解为位置、旋转、缩放，否则会提示错误且不改变层级。

### 刚体动画

模型或模型组根对象的 `userData.pureJS3DAnimations` 是可选的动画数组；缺省表示无动画。每个动画名称在该对象内唯一：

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

参数重建、撤销/重做和导出保留动画。单模型导出不保存实例静态变换，但保存相对动画；模型组快照保存各层对象的动画和静态局部变换。预览姿态不写入导出。若对象关闭自动矩阵更新，其矩阵必须能无损分解为位置、旋转和缩放；剪切等不可分解变换会报错。外部播放接口与示例见[导出接入文档](./EXPORT_USAGE.md)。

### 参数化动画

同一 `pureJS3DAnimations` 数组可同时包含关键帧动画和参数化动画。参数化动画不包含关键帧；它存储参数描述和自包含的计算函数体，由播放器按经过时间计算目标部件的相对变换：

```js
group.userData.pureJS3DAnimations = [{
  name: '参数摆动',
  type: 'parametric',
  duration: 2, // 可选；不提供时持续播放直到停止
  targets: { arm: ['Arm'] }, // 每段为直接子对象名称或子对象序号；[] 表示模型根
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
- `targets` 将别名映射到从动画所在对象出发的直接子对象路径；可混用名称和从 0 开始的序号。名称在同级中必须唯一，模型实例名称可省略编辑器添加的 ID 后缀。序号路径依赖子对象顺序，调整层级后需同步修改；找不到或重复的目标会报错。
- `source` 是 `function (elapsed, p) { ... }` 的函数体字符串，必须自包含、同步且无副作用，不引用模型脚本闭包或直接修改对象。`elapsed` 单位为秒，`p` 是参数裸值。返回以目标别名为键的对象，每个值可包含 `position`、`rotation`、`scale` 三维数组；省略的目标或分量使用零位移、零旋转、单位缩放。旋转使用度数和 XYZ 欧拉角。返回 `undefined` 时保持当前姿态，时间继续前进。
- 这些值相对于**各目标播放前的局部变换**；位置沿目标父级坐标轴相加，旋转四元数右乘，缩放逐轴相乘。停止播放恢复所有目标原状态。实时修改参数会用当前时间重新计算，可能使姿态跳变；若需匀速旋转，可用 `elapsed * p.speed`（速度以度/秒计）。
- `duration` 如提供，必须是大于 0 的有限秒数，支持四种播放方式；累积播放使用函数在 0 和 `duration` 的输出计算每周期变换差。无 `duration` 时持续播放，不能选择循环、往复或累积。模型函数每次应创建独立的动画数据。
- 播放器会使用 `new Function` 编译 `source`；这与模型脚本一样以页面权限执行，**不是沙箱，只加载可信 JS**。播放期间不要修改目标对象的变换或层级。

### 原点

「基础信息」中的「修改原点」按当前对象局部坐标接收相对偏移；确认后补偿根位置及直接子对象的位置，保持内容的世界变换不变。组内对象的面板位置随父组原点变更而更新为新的相对坐标。

`userData.pureJS3DOrigin` 是编辑器保留字段，表示相对于原始模型内容的累计局部原点偏移，格式为三个有限数字组成的数组；缺省为 `[0, 0, 0]`。普通模型不要手动设置该字段。它记录已应用的内部偏移，加载快照时不可再次平移。

参数重建会将旧对象的累计原点应用到新内容，并保留根的实例变换。模型导出在原始模板外应用原点设置，保留原始模板和参数描述，避免反复编辑或导出时重复偏移；仍不包含实例位置、旋转、缩放。模型组快照保存各层原点及补偿后的局部变换，重新加载后可继续修改原点及参数。

## 7. 兼容旧文件

新代码使用 `window.Models`、`modelFunctionName`、`pureJS3DGroup` 和 `pureJS3DModel`。组导出默认文件名为 `model-group.js`，入口为 `window.Models.createModelGroup()`，仅注册这一个入口。

编辑器保留 `window.Elements` 作为 `window.Models` 的兼容别名，旧模型函数及 `createScene()` 文件仍可导入，旧组数据也可恢复编辑；不要求手动修改旧文件。重新导出使用新命名。早期只有外观快照的文件仍不能恢复未保存的参数。
