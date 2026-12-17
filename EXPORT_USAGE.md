# 在其他系统中加载导出模型与模型组

本文介绍如何在其他 Three.js 网页中使用本编辑器导出的 JS。导出文件是**普通脚本**，不是 ES module；它只注册模型函数，不会自动创建画布或显示内容。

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

`createModelGroup()` 每次返回一个新的模型组（`THREE.Group`），其中包含组内各模型的相对位置、旋转、缩放、当前外观和编辑器需要的参数信息。它**不是 `THREE.Scene`**，也不包含编辑器的相机、背景、灯光、网格或变换手柄；这些由目标系统自行创建。模型组文件依赖 `window.THREE.ObjectLoader`，目标系统必须提供与导出数据兼容的 Three.js。

重新载入本编辑器时，可分别选中组内模型，修改其参数和相对于父组的位置、旋转、缩放；再次导出时保留嵌套模型组。模型组文件以快照保存初始外观，并附带编辑器使用的参数描述和模板；其他系统需要自行实现参数编辑。带参数模型必须有有效模板才能进行组导出，无参数且无模板的旧模型作为无参数快照保留。文件不包含完整 HTML 或渲染循环，也不保证保留模型脚本的闭包、事件处理器或自定义类行为。动画是未来扩展，本版不支持动画编辑和导出。

编辑器左侧层级列表可以选中任意模型组，整体移动、旋转和缩放，或选中组内模型独立编辑。抽屉的「导出」仅导出所选模型或模型组；导出组时保留该组的局部变换及全部后代，不烘焙原父组的变换。需要导出整个编辑区时，先将内容成组再导出。组内模型的局部变换始终相对于直接父组；改变父组变换无需修改各子模型参数。

模型组快照也保留每层模型和模型组的自定义原点及补偿后的相对变换，加载即可展示，无需额外处理 `userData.pureJS3DOrigin`。该字段是已应用原点偏移的记录，不要再次平移内容。重新导入编辑器后修改参数仍保留原点，旋转和缩放围绕各自原点进行。

## 3. 展示单个模型

将示例中的 `model-group.js` 换为导出的模型文件，并将 `createModelGroup()` 换为对应的模型函数名。例如，导出 `createExample` 模型后：

```html
<!-- 放在设置 window.THREE 之后 -->
<script src="./Example.editable.js"></script>
```

```js
// 替换示例中创建 contents 的语句
const contents = window.Models.createExample();
scene.add(contents);
```

模型函数名取决于原模型，不由文件名决定。参数版可以调用时传入裸值，未传的参数使用导出时的值：

```js
const model = window.Models.createExample({
  size: 2.5,
  color: '#ff0000'
});
scene.add(model);
```

模型导出不包含实例的位置、旋转和缩放；需要时在目标系统对返回的根容器设置 `position`、`rotation` 和 `scale`。模型函数中由参数定义的几何尺寸、内部位置不受影响。当前模型导出保留参数，同时提供对应的 `window.Models.exampleParams` 和模板，可重新载入编辑器继续编辑。以前导出的固化版仍可使用，但不读取参数，也没有参数描述和模板。

自定义原点属于模型定义，会由导出的模型函数自动应用到内部内容；即使传入新参数也保留原点。根容器仍由目标系统摆放，其原点就是自定义后的枢轴，无需宿主再次补偿。由于单模型不携带编辑器中的实例位置，放到宿主原点时不保证与编辑器原先的世界位置相同。

旧文件可直接导入新版编辑器；新版编辑器同时支持 `window.Models` 和旧的 `window.Elements`。在其他系统中直接展示旧文件时，仍使用文件实际注册的入口（如 `window.Elements.createScene()`），不要将新示例的入口直接套用到旧文件。重新导出后使用新命名。

## 4. 常见问题

- **`THREE` 未定义**：确认加载导出 JS 和调用模型函数前已设置 `window.THREE`。
- **`window.Models.createXxx` 不是函数**：检查脚本路径、加载顺序以及实际模型函数名；模型和模型组文件均须先执行，再调用模型函数。
- **画面为空**：确认 Group 已加入目标 Scene，且目标系统已创建相机、渲染器和灯光。模型可能在相机视野之外，可调整相机位置及控制器目标。
- **重新加载模型组后无法编辑原来的各模型**：旧版组导出只有整体快照，无法恢复未保存的模型信息；请使用原始模型在新版编辑器中重新创建并进行组导出。
- **提示缺少参数模板**：带参数的模型需要按[模型格式规范](./MODEL_FORMAT.md)提供对应模板，才能保留可编辑参数并进行组导出。
- **贴图导出失败**：组导出依赖 Three.js 序列化；无法嵌入的外部贴图或无法序列化的资源会提示错误。导出后应在目标系统验证所用材质和资源。

**安全提示：**导出 JS 加载时会以网页权限执行。只运行可信来源的脚本，不要将不可信脚本作为沙箱内容使用。
