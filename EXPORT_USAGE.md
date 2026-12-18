# 在其他系统中加载导出模型与模型组

本文介绍如何在其他 Three.js 网页中使用本编辑器导出的 JS。导出文件是**普通脚本**，不是 ES module；它只注册模型函数，不会自动创建画布或显示内容。

**独立版（默认）**内置运行时，只需在导出脚本前提供 `window.THREE`。下方完整示例使用独立版。

**标准版**供编辑器或共享运行时的项目使用。先提供 `window.THREE`，再加载公共脚本和模型文件。新导出的模型仅当根或后代含动画时才需要 [animation-runtime.js](./animation-runtime.js)；[group-runtime.js](./group-runtime.js) 始终需要。公共脚本在同一页面只需加载一次。较早导出的标准版仍可能检查两份运行时：

```html
<script src="./animation-runtime.js"></script><!-- 无动画的新导出可省略 -->
<script src="./group-runtime.js"></script>
<script src="./model-group.standard.js"></script>
```

两版都使用第 4 版模型格式。新标准版需要配套运行时的 `PureJS3DGroups.version === 4` 且 `textureBindingVersion === 1`；新独立版也不能与不满足这些条件的既有运行时混用。请同步更新 `group-runtime.js` 并重新导出旧独立版。`createModelGroup()` 直接返回导出的组或 Mesh，不额外包装。详见[模型格式规范](./MODEL_FORMAT.md)。

使用[公共函数](./MODEL_FORMAT.md#公共函数)的标准版和手写模型需使用 `PureJS3DGroups.functionVersion === 1` 的组运行时；有动画时还需 `PureJS3DAnimations.functionVersion === 1` 的动画运行时。独立版已内置所需支持。函数表随模型交付，不需要在宿主页面注册同名全局函数。宿主须允许动态函数编译，只加载可信脚本。

## 1. 准备文件

使用与编辑器兼容的 Three.js，当前项目使用 **0.170.0**。下面的离线示例直接使用项目中的 [Three.js 本地包](./vendor/three-orbit-controls.min.js)，其中也包含 OrbitControls。

将文件按以下结构复制到目标系统（文件名可按需调整）：

```text
viewer/
  index.html
  model-group.js                    # 组导出的模型组
  vendor/
    three-orbit-controls.min.js
```

使用项目本地包时，HTML 先加载它，再将 `window.ThreeEditorVendor.THREE` 赋给 `window.THREE`，最后加载导出的 JS。目标系统若已有 Three.js，可改为由该系统提供 `window.THREE`，无需再加载本地包；应使用兼容版本，且各模型共用同一个 Three.js 实例。

## 2. 完整示例：展示导出的模型组

将以下内容保存为上述 `viewer/index.html`，双击打开。示例使用本地依赖和 `model-group.js`，无需联网：

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>模型组预览</title>
  <style>
    html, body { margin: 0; height: 100%; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
  <script src="./vendor/three-orbit-controls.min.js"></script>
  <script>
    window.THREE = window.ThreeEditorVendor.THREE;
  </script>
  <script src="./model-group.js"></script>
</head>
<body>
  <script>
    const THREE = window.THREE;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x111827);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(9, 7, 12);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    document.body.append(renderer.domElement);

    const controls = new window.ThreeEditorVendor.OrbitControls(camera, renderer.domElement);
    controls.target.set(1, 1, 0);
    controls.update();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 3));

    const contents = window.Models.createModelGroup();
    scene.add(contents);

    function resize() {
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    }
    window.addEventListener('resize', resize);
    resize();
    renderer.setAnimationLoop(() => renderer.render(scene, camera));
  </script>
</body>
</html>
```

`createModelGroup()` 每次返回一个新的 `THREE.Group` 或 `THREE.Mesh`，保留后代的局部变换、当前外观和编辑器需要的参数信息。导出根自身的位置、旋转和缩放由目标系统重新设置。它**不是 `THREE.Scene`**，也不包含编辑器的相机、背景、灯光、网格或变换手柄；这些由目标系统自行创建。模型文件依赖 `window.THREE.ObjectLoader`，目标系统必须提供与导出数据兼容的 Three.js。

导出脚本中的 `model` 只有 `functions`、`materials`、`geometries`、`object` 四项。基础形体直接写在 `Mesh.geometry` 中；只有缓冲几何体才引用 `geometries` 中的 UUID。纹理在材质 `map` 内，几何和材质通过 `bindings` 引用参数。自定义参数、变换表达式及动画位于对应节点的 `userData`。重新载入编辑器即可继续编辑。

编辑器左侧层级列表可以选中任意模型组，整体移动、旋转和缩放，或选中组内模型独立编辑。抽屉的「导出」仅导出所选模型或模型组；导出组时不包含所选组自身或其父组的变换，保留后代的局部变换。需要导出整个编辑区时，先将内容成组再导出。组内模型的局部变换始终相对于直接父组；改变父组变换无需修改各子模型参数。

模型组快照也保留每层模型和模型组的自定义原点及补偿后的相对变换，加载即可展示，无需额外处理 `userData.pureJS3DOrigin`。该字段是已应用原点偏移的记录，不要再次平移内容。重新导入编辑器后修改参数仍保留原点，旋转和缩放围绕各自原点进行。

### 传入颜色贴图

两版均内嵌上传的图片。以下接口用于普通图片，不用于程序化纹理。省略 `texture` 使用导出值，传入完整数据 URL 替换根贴图，传入 `null` 清除根贴图。子级自己的贴图不受影响。

```js
// 以网页中的 canvas 为例，也可直接传入已有的图片数据 URL。
const texture = canvas.toDataURL('image/png');
const contents = window.Models.createModelGroup({ texture });
scene.add(contents);
```

已创建的对象可调用 `window.PureJS3DGroups.setTexture(node, texture)`，传 `null` 恢复继承。使用 PNG、JPEG 或 WebP，图片异步解码，需在加载完成后继续渲染。贴图使用现有 UV，材质颜色不再给图片染色，灯光和其他材质效果仍生效。

长方体（包括组内长方体）的逐面贴图也嵌入导出文件，面顺序为 +X、-X、+Y、-Y、+Z、-Z。可对导出的长方体调用 `window.PureJS3DGroups.setBoxFaceTexture(box, index, texture)` 替换某一面；`index` 为 0–5，传 `null` 恢复该面的整体或继承贴图。调用 `setTexture` 替换整体贴图时，逐面贴图仍优先。

### 只修改铭牌文字

加载 [procedural-texture.js](./models/procedural-texture.js) 后，直接传入根组的自定义参数，不需要自己创建纹理。使用编辑器导出的完整组时，将工厂换成 `window.Models.createModelGroup`。

```js
const device = window.Models.createDevice({ title: '设备 B02' });
scene.add(device);
window.PureJS3DGroups.update(device, device, { title: '设备 C03' });
const panel = device.getObjectByName('铭牌面板');
window.PureJS3DGroups.update(device, panel, { roughness: 0.3 });
```

参数声明在各自节点：`title` 属于根组，`roughness` 属于面板 Mesh。更新时第二个参数传入声明该参数的节点，不需要全局参数表。参数变化只重绘引用它的纹理，不改变其他实例。若已用 `textures.label` 覆盖整张铭牌，则该实例仍显示外部纹理。要保留文字联动，请只传 `title`。

纹理绑定值优先于 `map.params` 的同名默认值，但不会改写默认值；绑定路径无效会报错。共享材质按每个引用 Mesh 的作用域求值；继承贴图按声明它的 Group 求值，后代沿用结果。同步求值或贴图应用失败时，此次参数更新回滚；外部 JS 副作用和图片异步解码不在回滚范围内。参数更新不支持替换函数源码。

### 按名称覆盖程序化纹理

以编辑器导出的[铭牌示例](./models/procedural-texture.js)为例。直接使用示例源文件时，先加载 Three.js 和 `group-runtime.js`，工厂名换成 `window.Models.createDevice`。

```js
const canvas = document.createElement('canvas');
canvas.width = 512;
canvas.height = 256;
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#153966';
ctx.fillRect(0, 0, 512, 256);
ctx.fillStyle = 'white';
ctx.font = 'bold 72px sans-serif';
ctx.fillText('设备 B02', 80, 150);
const label = new window.THREE.CanvasTexture(canvas);
label.colorSpace = window.THREE.SRGBColorSpace;

const create = window.Models.createModelGroup;
const a = create();
const b = create({ textures: { label } });
b.position.x = 5;
scene.add(a, b);
```

`a` 显示默认铭牌，`b` 仅替换 `label`，两者仍使用默认 `grid`。`textures` 是名称到 `THREE.Texture` 的映射，覆盖该实例内所有同名声明，跳过相应绘图代码。未知名称或无效纹理会报错。省略对应键即可使用默认程序；不要用 `texture`、`setTexture` 或 `setBoxFaceTexture` 覆盖程序化纹理。

传入的纹理按引用使用，不写回模型或后续实例。若主动把同一对象传给多个实例，更新它会影响所有使用者。重绘外部画布后设置 `label.needsUpdate = true`；所有使用者释放后由调用方执行 `label.dispose()`。默认绘图程序需要 Canvas 2D，并通过 `new Function` 执行，只加载可信脚本。

## 3. 使用示例和组参数

直接使用项目中的 [参数组](./models/parameter-groups.js) 或 [茶壶](./models/teapot.js) 时，先加载 Three.js 和 `group-runtime.js`，再加载对应脚本。以下代码假定两个脚本都已加载：

```js
const root = window.Models.createParameterGroups();
window.PureJS3DGroups.update(root, root, { width: 4 });
window.PureJS3DGroups.update(root, root.children[1], { offset: 1 });
scene.add(root);

const teapot = window.Models.createTeapot();
teapot.position.z = 3;
scene.add(teapot);
```

使用编辑器导出的文件时统一调用 `window.Models.createModelGroup()`。多个导出文件使用同名入口，请在加载下一个文件前创建对象或保留函数引用。

## 4. 按需播放刚体动画

带动画的独立版内含播放器，标准版使用公共播放器。无动画的独立版不会安装播放器。动画不会自动播放；调用方选择承载动画的模型、组或内部部件对象及动画名，并在自己的渲染循环中传入经过的秒数。可先查看 `object.userData.pureJS3DAnimations` 或播放器的 `names`；同一对象的不同动画名应唯一。

例如，将下面代码用于上面示例中 `contents` 创建之后，并以这里的循环替换原来的 `renderer.setAnimationLoop(...)`。`移动并旋转` 需替换成实际动画名：

```js
let target = null;
contents.traverse((object) => {
  if (!target && object.userData.pureJS3DAnimations?.some((animation) => animation.name === '移动并旋转')) {
    target = object;
  }
});
if (!target) throw new Error('未找到需要播放的动画');
const player = window.PureJS3DAnimations.createPlayer(target);
console.log(player.names); // 该对象上的动画名
const clock = new THREE.Clock();

// 可在点击按钮、收到消息等任意时机选择播放方式：
player.play('移动并旋转', 'accumulate');
renderer.setAnimationLoop(() => {
  player.update(clock.getDelta()); // 秒；未播放时也可以调用
  renderer.render(scene, camera);
});
// player.stop(); // 停止并恢复该对象播放前的变换
```

动画可在根或任意后代上。上例选择第一个匹配对象；若有重名，请通过层级定位。不同对象可分别创建播放器；同一播放器切换动画会先恢复原状态。

`play(name, mode)` 的模式在播放时选择：`once` 到末帧后保持姿态，`repeat` 循环，`pingpong` 往复，`accumulate` 每周期累积首尾变换差。累积时位置差相加、旋转差复合、缩放比相乘；首帧各轴缩放须非零。例如 1 秒内移动 1 单位，累积播放 3 秒后移动 3 单位。`stop()` 恢复播放前的位置、旋转和缩放；播放期间不要另行修改目标的这三项变换。关键帧坐标含义和数据结构见[模型格式规范](./MODEL_FORMAT.md)。导出的是静态基准姿态及动画数据，而不是导出时预览的瞬间姿态。

省略模式时默认单次播放；动画显式带 `loop` 时使用其设置。

### 参数化动画

参数化动画与关键帧动画使用同一个播放器和 `play`、`update`、`stop` 接口。可选的第三个参数传入本次播放的初始参数，播放期间用 `setParams` 更新：

```js
player.play('参数化旋转与摆动', 'once', { speed: 90, enabled: true });
// 与上例相同，在渲染循环中调用 player.update(deltaSeconds)
player.setParams({ amplitude: 45, phase: 1 });
player.stop();
```

播放器参数只作用于本次播放，编辑器提交的参数会写入节点声明。无周期的动画只能持续播放到停止；带周期的动画支持四种模式。停止会恢复所有目标的姿态。

参数化动画的 `compute` 公共函数或 `source` 函数体随模型保存，以页面权限运行，不是沙箱。只加载可信模型；格式及部件路径规则见[模型格式规范](./MODEL_FORMAT.md)。

## 5. 常见问题

- **`THREE` 未定义**：确认加载导出 JS 和调用模型函数前已设置 `window.THREE`。
- **`window.Models.createXxx` 不是函数**：检查脚本路径、加载顺序以及实际模型函数名；模型和模型组文件均须先执行，再调用模型函数。
- **画面为空**：确认 Group 已加入目标 Scene，且目标系统已创建相机、渲染器和灯光。模型可能在相机视野之外，可调整相机位置及控制器目标。
- **加载失败**：检查是否使用当前声明式格式及配套运行时，不要混用旧脚本。
- **贴图导出失败**：组导出依赖 Three.js 序列化；无法嵌入的外部贴图或无法序列化的资源会提示错误。导出后应在目标系统验证所用材质和资源。

**安全提示：**导出 JS 加载时会以网页权限执行。只运行可信来源的脚本，不要将不可信脚本作为沙箱内容使用。
