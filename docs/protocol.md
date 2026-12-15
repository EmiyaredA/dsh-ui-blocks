# UI Blocks 协议 v1

调用方用 JSON 描述界面。DSH 提供会话、文件服务和消息队列。UI Blocks 管理每张卡片的展示、草稿、校验和投递。确认、拒绝或请求 AI 都是用户意图，由调用方按业务规则和宿主权限处理。

## 调用和引用

DSH 工具名为 `ui_blocks`。用 `{"op":"help"}` 获取简明的英文调用说明。成功渲染后，助手可以在正文中引用 `[组ID/卡片ID]`，并结束本轮等待用户输入。渲染工具的返回值本身没有表达用户同意。

| 字段 | 约定 |
| --- | --- |
| `op` | `render` 新建一组，`update` 更新原组，`define` 注册模板，`help` 查询协议 |
| `id` | 会话内的组 ID，创建和更新时必填 |
| `title` | 组标题，可选 |
| `mode` | `batch` 为默认值，`instant` 逐项发送。在创建时选定 |
| `cards` | 1–16 张卡片。每张有 `id`、`title`、`blocks`，可选 `description`、`data`、`actions` |
| `templates` | 会话内的命名块数组，可以随声明一起传入，也可以预先注册 |
| `baseRevision` | 更新时建议传入上次返回的版本号，拒绝陈旧更新 |

ID 以英文字母开头，后续使用字母、数字、下划线或短横线，长度不超过 64。原型属性名及 `prototype` 保留。素材 ID 不能以 `local-` 开头。字段 ID 在一张卡内唯一，素材 ID 在同一媒体块内唯一。每张卡的动作 ID 也必须唯一。显示名可以使用中文并允许重复。

```json
{
  "op": "render",
  "id": "visit",
  "title": "出行安排",
  "mode": "batch",
  "cards": [
    {
      "id": "time",
      "title": "预约",
      "blocks": [
        {
          "type": "row",
          "children": [
            { "type": "date", "id": "date", "label": "日期", "required": true },
            { "type": "number", "id": "count", "label": "人数", "initial": 2, "min": 1, "step": 1 }
          ]
        },
        { "type": "checkbox", "id": "extra", "label": "补充备注" },
        { "type": "input", "id": "note", "label": "备注", "when": { "field": "extra", "equals": true } },
        { "type": "text", "text": "共 {{count}} 位" }
      ],
      "actions": [
        { "id": "skip", "kind": "reject", "label": "跳过" },
        { "id": "ok", "kind": "submit", "label": "确认" }
      ]
    }
  ]
}
```

## 内容和数据绑定

- `box`、`list`、`row`、`grid` 通过 `children` 嵌套，均可带 `label`。`box` 带背景，`list` 以分隔线分组，`row` 自动换行，`grid.columns` 为 1–4，窄屏自动变为一列。
- `heading`、`text`、`code` 都接受 `text`。`{{fieldId}}` 显示本卡当前字段，`{{data.key}}` 读取 `card.data`。值按文本显示，不执行表达式或 HTML。
- `divider` 插入分隔线。`table` 使用 `columns: string[]` 和 `rows: (string | number | boolean)[][]`，每行宽度必须与列数相同。
- `when: {"field":"key","equals":true}` 根据本卡字段做严格相等判断。隐藏块保持本地值，提交时排除它们及其子项。
- `data` 是键值字典，允许字符串、布尔值、数字或字符串数组。它只提供显示数据。要让 AI 收到用户选择，定义有 ID 的输入控件。

### 表单字段

所有表单控件都有 `id`、`type` 和 `label`。可选 `placeholder`、`initial`、`required`、`sensitive`。未设置 `actions` 的卡片只读。

| type | 值 | 约束 |
| --- | --- | --- |
| `input`、`textarea` | 字符串 | 最多 16,000 字符，必填忽略纯空白 |
| `date` | 字符串 | `YYYY-MM-DD` 或空值 |
| `number` | 数字或空字符串 | 可设 `min`、`max`、`step` |
| `slider` | 数字 | 默认范围 0–100、步长 1 |
| `checkbox` | 布尔值 | 默认 `false`，必填时需勾选 |
| `radio`、`select` | 字符串 | `options` 是 `{value,label}` 数组，值不可重复 |
| `multiselect` | 字符串数组 | 使用同样的 `options`，默认空数组 |
| `password` 或 `sensitive: true` | 仅本地 | 不允许默认值、文本引用和上送，也不写入草稿 |

请勿把隐私数据写入 `data`、`initial`、HTML 或工具参数。DSH 会保留工具调用及会话历史。

## 模板与原位更新

```json
{
  "op": "define",
  "templates": {
    "summary": [
      { "type": "heading", "text": "{{data.topic}}" },
      { "type": "text", "text": "{{data.body}}" },
      { "type": "input", "id": "edit", "label": "编辑意见" }
    ]
  }
}
```

```json
{
  "op": "render",
  "id": "compare",
  "mode": "instant",
  "cards": [
    {
      "id": "one",
      "title": "方案一",
      "data": { "topic": "标题", "body": "晨雾中的湖面" },
      "blocks": [{ "type": "template", "name": "summary" }],
      "actions": [
        { "kind": "request", "id": "rewrite", "label": "请 AI 改写", "include": ["edit"] },
        { "kind": "submit", "id": "save", "label": "采用" }
      ]
    }
  ]
}
```

模板展开后使用相同的控件和校验规则。它不会访问文件系统或直接运行脚本。每次回复可以在不同卡片上复用同一模板。引用不能循环。重新定义模板只影响后续展开。

收到 `rewrite` 请求后，调用方可以这样更新同一张卡片。

```json
{
  "op": "update",
  "id": "compare",
  "baseRevision": 1,
  "cards": [
    {
      "id": "one",
      "title": "方案一",
      "data": { "topic": "标题", "body": "晨雾散开，湖面亮了" },
      "blocks": [{ "type": "template", "name": "summary" }],
      "actions": [
        { "kind": "request", "id": "rewrite", "label": "请 AI 改写", "include": ["edit"] },
        { "kind": "submit", "id": "save", "label": "采用" }
      ]
    }
  ]
}
```

更新用相同 ID 对应**整张替换卡片**。省略的卡片保留，新 ID 追加。兼容的同名、同类型手工编辑值优先于新默认值。变更后的卡片需要重新决定。素材修订变化时旧标记失效。插件不维护业务历史。调用方可以组合 `radio`、`when` 和文本、媒体块切换不同结果，见 [template.json](../examples/template.json)。

## 媒体与附件

```json
{
  "type": "files",
  "id": "sources",
  "label": "素材",
  "assets": [
    { "id": "lake", "kind": "image", "name": "湖面", "src": "examples/media/lake.jpg" }
  ],
  "accept": ["image", "audio", "video", "file"],
  "initial": ["lake"],
  "multiple": true,
  "annotate": true
}
```

| type | 用途 |
| --- | --- |
| `image` / `gallery` | 单图或可切换的图集。`alt` 为图片替代文字 |
| `audio` / `video` | 原生播放、暂停、跳转，可标记一个时间区间 |
| `media` | 混合类型预览，工作区文档可交给宿主打开 |
| `files` | 混用已有素材和用户选择、拖放、粘贴的新文件，`accept` 限制新增类型 |

`assets` 最多 32 项，除 `files` 外至少一项。每项提供 `id`、`name`、`kind`、`src`。`kind` 为 `image`、`audio`、`video`、`file` 之一。宿主检查路径和文件版本。首次载入与提交前分别核对修订。Web 客户端支持的实际编码取决于浏览器，文档打开能力取决于宿主。

- `src` 接受会话工作区内的相对路径。拒绝绝对路径、外部 URL、隐藏目录、上级跳转和越界链接。图像支持 PNG、JPEG、WebP、GIF、AVIF。音频支持 MP3、M4A、WAV、OGG、FLAC、AAC、Opus。视频支持 MP4、M4V、WebM、OGV、MOV。文档支持 PDF、Markdown、TXT、CSV、JSON、DOCX、PPTX、XLSX、SRT、VTT。内嵌图只接受 PNG、JPEG、WebP、GIF 的 base64 数据 URI，`src` 不超过 180,000 字符。
- `initial` 为素材 ID 数组。单项图像、音频、视频、混合媒体默认选中唯一素材。图集、多选和文件输入默认无选择。`multiple` 控制多选，`selectable` 控制选择按钮，`required` 要求至少选中一项。切换缩略图只改变预览。标记时自动选中该素材。
- `annotate: true` 开启局部标记。每份素材保存一个选区。图像可拖动新建、移动、拖右下角改大小、放大查看或清除。键盘聚焦图片后，回车建立初始选区，方向键移动，Shift 加方向键改大小，Delete 清除。音视频用双滑块、秒数输入或「当前」定位，支持回放选段。
- 工作区素材复用相对路径，内嵌图复用组、卡片、字段和素材 ID。用户文件经 DSH 上传后附在同一消息中。`attachment` 从 1 开始按附件次序计数，同名文件也能对应。上传凭证只用于所属会话本次投递。
- 调整或清除选段会取消该片段正在准备的回放；可在准备期间点击「取消回放」。已取消的旧请求随后成功或失败都不会恢复回放或覆盖当前提示。
- 图像的 `mark` 形如 `{"type":"rect","x":0.1,"y":0.2,"width":0.3,"height":0.4,"basisWidth":1160,"basisHeight":550}`。原点在方向校正后的完整图像左上角。前四个量是相对比例，尺寸基准为原预览图的自然像素，不包括留白。DSH 可能变换图片尺寸或压缩，使用归一化比例定位。音视频的 `mark` 形如 `{"type":"time","startMs":12000,"endMs":18000}`。两种标记都不裁切原素材。
- 工作区预览按 1 MiB 分段读取，在内存中拼接为 Blob。单个工作区文件的卡内预览上限 128 MiB。更大素材请用工作区工具处理。用户本地文件直接使用浏览器 File 预览，上传限制由 DSH 决定。

## 动态 HTML

```json
{
  "type": "html",
  "fields": [
    { "type": "input", "id": "name", "label": "标题", "initial": "湖边" },
    { "type": "checkbox", "id": "show", "label": "显示说明", "initial": true }
  ],
  "html": "<section style=\"display:grid;gap:12px\"><h2 data-text=\"name\"></h2><p data-visible=\"show\">预览</p><label>标题<input data-field=\"name\"></label><label><input type=\"checkbox\" data-field=\"show\">显示说明</label></section>"
}
```

- 字段必须在 `fields` 中声明，且每项恰好绑定一个类型相符的 `input`、`textarea` 或 `select`。`input type="range"` 对应 `slider`，`select multiple` 对应 `multiselect`。纯 HTML 不提供字段时也可展示。
- `data-text="name"` 插入已声明字段的文本。`data-text="data.place"` 读取本卡 `data`。`data-visible="show"` 用真假值控制本地显示。它只改变显示。需要按条件排除提交字段时请用外层块的 `when`。
- `<img data-media="sources/lake" alt="湖面">` 引用同卡已声明的 `媒体块ID/素材ID`。音视频同理。只传入已明确引用的媒体 Blob，不传本地文件句柄、任意路径或宿主服务。
- 默认自适应高度，上限 720 px。可设置 `height` 为 60–720 的整数。支持常见文字、列表、表格、布局、输入和媒体标签，以及有限的内联颜色、间距、排版、Flex 和 Grid 样式。完整白名单见 [markup.ts](https://github.com/EmiyaredA/dsh-ui-blocks/blob/main/src/markup.ts)。
- 宿主校验 HTML。客户端使用无同源权限的沙盒 iframe、限制资源加载的 CSP 和独立 MessageChannel。只有插件内置的桥接脚本可运行。禁止自定义脚本、事件处理属性、链接、网络请求、表单提交、任意 URL 及直接调用工具。发送动作统一由外层卡片提供。

## 动作和投递

每个 `action` 有 `id`、`kind`、`label`，可用 `primary: true` 突出显示。卡片最多 10 个动作。

| kind | 行为 |
| --- | --- |
| `set` | 把 `values` 写入本地已声明的普通字段 |
| `reset` | 清除当前卡的编辑、文件引用、选择和标记，恢复初始值 |
| `request` | 立即发起中间请求，允许后续编辑和最终决定，不影响其他卡 |
| `submit` | 提交最终字段和已选素材 |
| `reject` | 只回传拒绝决定，不带字段或文件 |

`include` 列出 `request` 或 `submit` 要发送的字段 ID。省略时选用全部可见、非敏感字段。空数组表示只发动作。发送前校验本次实际包含的字段。普通输入与本地预览不触发上传。

`instant` 中每次最终决定都会发送一条消息。`batch` 中先记录每张有最终操作的卡的决定，编辑该卡会撤销旧决定，最后点击「统一提交」。只读卡及只有本地操作或请求的卡不计入进度。

示例消息保留数据类型和换行的 JSON 转义。

```text
[UI visit · v1] 出行安排
[visit/time] 确认 (submit / ok) {"date":"2027-01-18","count":2,"extra":false}
```

长于 1,800 字符的正文改为随本条消息发送的文本附件。短消息列出附件编号和名称。普通输入都应作为数据理解，调用方须独立验证写入目标、权限和操作条件。

### 状态和恢复

1. `sending` 阶段只上传本次动作包含的新文件。可尝试取消，已经存入 DSH 的附件不会因此删除。
2. `queued` 表示 `session.prompt` 的 `mode: "queue"` 已被接收或出现在待处理队列中。宿主忙时稍后处理。
3. `sent` 表示通过原会话的 `user/message` 日志看到了同一请求标识。模型回复和业务执行结果另行展示。
4. 失败保留草稿。对未更改的相同操作重试时复用请求标识。若确认消息已经离开队列且没有送达记录，用户核对后可发起新的提交。

未提交草稿按浏览器、会话、组、原始工具调用和卡片区分。重开后恢复字段、选择、文件描述和有效标记。本地文件内容、密码与敏感字段不写入存储。重选时对不超过 32 MiB 的文件核对 SHA-256，只有内容相同才继承标记。超过该大小或浏览器无法核对时需要重新标记。清除草稿可让当前卡片恢复为初始状态。已完成的最终提交只保留回执。

### 资源限制与调用方检查

单条声明最多 256,000 个 JSON 字符。单卡展开最多 200 块、300,000 字符，整组最多 400,000 字符。每会话保留最多 32 个命名模板。会话投影保留最近更新的 40 组，最多约 125 万字符。更早的组可能归档。单个 HTML 块上限 32,000 字符、600 个节点。

在源码目录运行 `npm run build` 后，`dist/ui-blocks.schema.json` 可用于编辑器补全。TypeScript 使用者可这样做结构和语义校验。

```ts
import { prepare, type Declaration } from 'dsh-ui-blocks/protocol'

const spec: Declaration = {
  op: 'render',
  id: 'hello',
  cards: [{ id: 'one', title: 'Hello', blocks: [{ type: 'text', text: 'Welcome' }] }]
}
const result = prepare(spec)
console.log(result.group?.cards[0].title)
```

`prepare` 只在调用方进程中校验和展开。要把结果展示给用户，请把原始声明交给当前 DSH 会话里的 `ui_blocks` 工具。工作区权限与素材版本由宿主在工具执行时检查。
