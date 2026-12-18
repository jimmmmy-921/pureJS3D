---
name: purejs3d-models
description: 在其他 Three.js 项目接入 pureJS3D 导出的模型，或生成、修改可在 pureJS3D 编辑器回载并继续编辑的声明式模型 JS。
---

# pureJS3D 模型接入与生成

先区分任务：已有模型要显示，走「接入」；需要交付可编辑模型文件，走「生成」。两者都需要时，先验证模型能回载，再接入。下文路径相对于 pureJS3D 仓库根目录；若 Skill 已复制到其他项目，使用提供的仓库或文档副本。

模型 JS、表达式和动画函数不是沙箱。先审查代码，只执行可信脚本。

## 接入现有场景

1. 对照 `EXPORT_USAGE.md` 检查脚本内容和宿主的 Three.js 版本。复用宿主的 Three.js 实例并先暴露为 `window.THREE`。独立版随后加载模型即可；标准版和不内置运行时的手写声明按顺序加载 `animation-runtime.js`、`group-runtime.js`、模型 JS。使用普通脚本，不把模型当成 ES 模块。
2. 导出文件统一注册 `window.Models.createModelGroup`；手写文件用其实际注册名。多个导出文件会覆盖同名入口，加载下一个前保存函数引用。
3. 每个实例单独调用工厂。返回值是未挂载的 Group 或 Mesh，不是场景。由宿主负责摆放、相机、照明和渲染，不要重复创建画布。

```js
const createDesk = window.Models.createModelGroup;
const left = createDesk();
const right = createDesk();
right.position.x = 4;
scene.add(left, right);
```

确认两个实例均可见，移动其中一个不会移动另一个。不要依赖编辑器中导出根节点的位置、旋转或缩放；只有后代的局部变换随模型保留。

## 生成可回载模型

1. 从 `MODEL_FORMAT.md` 的最小完整示例开始。嵌套参数参考 `models/parameter-groups.js`。默认交付一个普通 `.js` 文件，不输出 HTML、渲染循环或依赖网络的资源。
2. 使用可 JSON 序列化的 `model`，含唯一根 `object`、`geometries` 和 `materials`。组在 `userData` 标记 `pureJS3DGroup: 1`，通过 `children` 组织部件；Mesh 标记 `pureJS3DShape: 1`，通过 UUID 引用几何和材质。为节点取可读名称和唯一 UUID。Y 轴向上。
3. 按用户要单独编辑的部件拆分，优先用带构造参数的基础几何体，而非把整个模型合并成顶点数据。把联动参数放在共同祖先组的 `userData.pureJS3DParameters`，在子节点的 `userData.pureJS3DExpressions` 只绑定需要联动的字段。例如桌宽 `groups.desk.width` 驱动桌面的 `geometry.width`，右腿的 `position.x` 可用 `groups.desk.width / 2 - 0.1`。绑定字段只读，其他轴保留手动编辑能力。
4. 在同一个立即执行函数中定义 `model` 并注册**一个**工厂。保留已有注册表，名称匹配 `^create[A-Z][A-Za-z0-9_]*$`。不要直接返回手工拼装的 Three.js 对象。

```js
window.Models = window.Models || {};
window.Models.createDesk = (params) => window.PureJS3DGroups.createModel(model, params);
```

5. 双击 `index.html`，通过「加载模型」打开文件。检查部件层级，修改一个自定义参数（如有）及一个未绑定字段。选择包含全部参数依赖的根导出，在空场景重新加载，核对修改值、部件相对位置，再次修改确认联动仍有效。只有顶点数据的网格不应承诺可编辑基础尺寸。

交付时说明文件、工厂名、运行时依赖、可编辑项与验证结果。未实际执行的步骤标为待验证。
