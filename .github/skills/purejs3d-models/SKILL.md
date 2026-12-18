---
name: purejs3d-models
description: 接入 pureJS3D 导出模型，将已有 Three.js 模型转换为 pureJS3D 声明式 JS，或生成、修改可回载的模型和只读 Canvas 程序化纹理。
---

# pureJS3D 模型接入、转换与生成

先区分任务：在其他项目显示 pureJS3D 模型，走「接入」；将已有 Three.js 模型改为可编辑 JS，走「转换」；从需求新建模型，走「生成」。若还需接入，先验证模型能回载。下文路径相对于 pureJS3D 仓库根目录；若 Skill 已复制到其他项目，使用提供的仓库或文档副本。

模型 JS、表达式、纹理绘图程序和动画函数不是沙箱。先审查代码，只执行可信脚本。

## 第 4 版模型结构

只生成 `const model = { functions: {}, materials: [], geometries: [], object: ... }`。使用第 4 版 `group-runtime.js`。自定义参数放在 Group 或 Mesh 自身的 `userData.pureJS3DParameters`，不要新增顶层参数表或为了参数创建包装组。资源以引用节点为作用域，`groups.节点ID.参数名` 可读取本节点及祖先参数。不同分支复用同一资源时，验证各自的修改互不影响。

基础形体直接内联到 Mesh，例如 `geometry: { type: 'BoxGeometry', width: 1, height: 1, depth: 1, bindings: { width: 'groups.desk.width' } }`，不要为它分配 UUID。顶层 `geometries` 只存放 `BufferGeometry`、`InstancedBufferGeometry`，没有则为 `[]`。转换旧版资源表时将基础形体及绑定移到每个使用它的节点。

节点变换写入 `userData.pureJS3DExpressions`，几何构造参数和材质属性写在各自的 `bindings`，均可使用表达式或已注册的计算函数。例：材质 `bindings: { color: 'groups.desk.tint' }`。不要将 `geometry.width` 写入变换表达式。

## 公共 JS 函数

- 纹理和动画优先直接在 `model.functions` 内写同步箭头函数和辅助函数。单表时用 `draw: 'drawLabel'`、`compute: 'move'` 引用，签名分别为 `(ctx, width, height, p)`、`(elapsed, p)`。运行时重建同表作用域，函数内可直接调用 `fillBackground(...)`。属性计算的字符串是表达式；若需函数引用，在外层块用 `const` 定义 `halfWidth`，将其登记到 `functions`，再写 `pureJS3DExpressions: { 'position.x': halfWidth }`。
- 一个函数可多处引用；同表辅助函数按注册名相互调用，定义顺序无关，不同模型的表隔离。不要捕获外部变量或依赖 `this`，不要使用方法简写、异步函数或绑定函数。缺失的自由变量可能到实际调用时才报错。转换已有模型时把可变闭包数据改为显式参数。旧 `source` 字符串与属性表达式仍可用，不要给同一入口同时写 `source` 和函数引用。
- 会话内部保存可序列化的函数表与引用，两版导出自动重建公共函数。不要手写内部快照格式。接入标准版时更新所需运行时。验证刷新、单独导出部件、完整模型导出再加载后仍能调用辅助函数。

## 程序化纹理（适用于三种任务）

- **生成**：参考 `models/procedural-texture.js`。在 `materials[].map` 放入 Base64 图片 URL 或 `type: 'canvas'` 声明，不建独立纹理表。组可通过 `material` 引用默认贴图材质，长方体逐面采用六个材质 UUID。使用 `draw` 引用同步公共函数，固定值放在 `params`，不要把整段生成代码作为自定义参数。
- **开放变量**：所有自定义参数均可编辑。将文字、字号、颜色等分别声明为相应节点的 `string`、`number`、`color` 参数。例如在 `id: 'device'` 的组中声明 `title: { type: 'string', label: '铭牌文字', value: '设备 A01' }`，在材质的 `map` 中写 `bindings: { title: 'groups.device.title' }`，通过 `p.title` 绘制。转换已有纹理时也按此区分可调变量与固定代码。
- **求值与导出**：`bindings` 覆盖同名 `params`，缺失路径报错，不修改原始 `params`；同步失败回滚参数和模型状态。共享材质的属性及 Mesh 贴图按引用 Mesh 求值，组默认贴图按该组求值，后代沿用结果。完整导出保留默认值和绑定；单独导出时仅冻结失去作用域的绑定。参数可热更新，函数源码不能在现有实例上热替换。
- **转换**：原模型用 Canvas 生成 `material.map` 时，提取绘图代码，把闭包数据移入可序列化的 `params`，保留尺寸、面序和复用关系。不要将程序烘焙为 Base64。仅有最终图片、依赖逐帧动画或无法等价转换时，说明限制并确认处理方式。
- **接入**：按 `EXPORT_USAGE.md` 在创建时传 `createDesk({ textures: { panel: myTexture } })`，值为 `THREE.Texture`。同名声明一起覆盖；不同部件要独立替换时使用不同名称。标准版同步更新公共运行时。
- **验收**：编辑器中修改组自定义参数，确认视口中的关联纹理重绘；右侧抽屉标识程序化纹理，不显示纹理预览，也不能上传覆盖或移除。导出完整组再加载，确认联动仍有效。只改文字用 `createDevice({ title: '设备 B02' })`；整张纹理覆盖时确认其他实例不变。

## 接入现有场景

1. 对照 `EXPORT_USAGE.md` 检查脚本内容和宿主的 Three.js 版本。复用宿主的 Three.js 实例并先暴露为 `window.THREE`。独立版随后加载模型即可；标准版和不内置运行时的手写声明先加载 `group-runtime.js`，再加载模型 JS。根或后代有动画、或旧脚本明确要求播放器时，在模型之前另加载 `animation-runtime.js`。使用普通脚本，不把模型当成 ES 模块。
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

## 转换已有 Three.js 模型

目标是交付符合 `MODEL_FORMAT.md` 的新 `.js` 文件，保留源文件。不要仅给原建模函数改名，也不要把整个场景或原加载器塞进模型工厂。

1. **定位模型。** 从源码、对象树或 Three.js JSON 中找到目标根，排除相机、灯光、辅助线和渲染循环。若场景含多个候选且目标不明确，先确认节点。记录原模型的层级、尺寸、朝向、材质和可调项，作为转换后的对照。
2. **整理层级。** 在副本上处理。普通容器转为 Group，独立部件保留为 Mesh，按下节第 2 步补齐标记和资源引用。保留父子局部变换，不要把世界矩阵逐层写入。区分场景摆放和模型固有变换：例如源根旋转用于把模型转成 Y 轴向上时，用单位变换的组包住它，让校正旋转留在子节点，避免再次导出时丢失。
3. **转换资源。** 可直接按源码重写声明，或在可信对象更新矩阵后用 `toJSON()` 提取对象树和资源表。能用构造参数还原的基础几何体保留原类型。若顶点已被修改而构造参数无法复现，改存实际 `BufferGeometry` 数据，保留索引、法线、UV、材质分组和几何体的非默认 `drawRange`。把贴图内嵌到材质，检查 UUID 引用完整，不依赖源项目路径。
4. **恢复可编辑性。** 从源代码提取尺寸和部件关系，按下节第 3 步转为组参数及表达式。例如源代码用 `width` 设置箱体宽度和把手位置，就让两者引用同一个组参数。只有静态网格时不要臆造联动。遇到骨骼动画、自定义着色器等无法等价表达的内容，说明差异并先确认是否接受静态化或替代材质，不要静默丢弃。
5. **交付并比对。** 按下节第 4、5 步注册工厂并回载验证。以相同摆放对比源模型和回载模型的包围盒尺寸、朝向、部件相对位置、材质与贴图；验证可单选部件、调整参数和再次导出。列出保留、替代及未验证的内容。

## 生成可回载模型

1. 从 `MODEL_FORMAT.md` 的最小完整示例开始。嵌套参数参考 `models/parameter-groups.js`。默认交付一个普通 `.js` 文件，不输出 HTML、渲染循环或依赖网络的资源。
2. `model` 含唯一根 `object`、`geometries`、`materials` 和 `functions`。除公共函数及其引用外，数据保持可 JSON 序列化。组在 `userData` 标记 `pureJS3DGroup: 1`，通过 `children` 组织部件；Mesh 标记 `pureJS3DShape: 1`，内联基础形体，通过 UUID 引用缓冲几何体和材质。为节点取可读名称和唯一 UUID。Y 轴向上。
3. 按用户要单独编辑的部件拆分，优先用带构造参数的基础几何体。单部件参数归该部件，跨部件联动参数归已有的共同祖先。例如桌宽 `groups.desk.width` 驱动桌面几何体的 `width`，右腿的 `position.x` 可用 `groups.desk.width / 2 - 0.1`。绑定字段只读，其他轴保留手动编辑能力。
4. 用普通 `{}` 块隔离 `const model`，不要包立即执行函数。在块末尾注册**一个**工厂。保留已有注册表，名称匹配 `^create[A-Z][A-Za-z0-9_]*$`。不要直接返回手工拼装的 Three.js 对象。

```js
{
  const model = { functions: {}, materials: [], geometries: [], object: { /* 模型根节点 */ } };

  window.Models ??= {};
  window.Models.createDesk = (params) =>
    window.PureJS3DGroups.createModel(model, params);
}
```

5. 双击 `index.html`，通过「加载模型」打开文件。检查部件层级，修改一个自定义参数（如有）及一个未绑定字段。选择包含全部参数依赖的根导出，在空场景重新加载，核对修改值、部件相对位置，再次修改确认联动仍有效。只有顶点数据的网格不应承诺可编辑基础尺寸。

交付时说明文件、工厂名、运行时依赖、可编辑项与验证结果。未实际执行的步骤标为待验证。
