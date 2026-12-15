# UI Blocks for DSH

在 DeepSeek Harness 的会话里展示可编辑的表单、媒体列表和自定义 HTML。AI 用 `ui_blocks` 声明内容和动作。用户在原回复下查看、修改、框选或标记时间段，确认后把结果发回同一会话。

UI Blocks 只管理界面、绑定、草稿和事件。每个应用自行定义“采用”“检查”“改写”等操作的业务含义，也负责真正执行写入。可以独立使用，无需安装其他业务插件。

[安装](#安装到-dsh) · [组件与事件协议](docs/protocol.md) · [示例](examples/) · [English quick start](#english-quick-start) · [MIT](LICENSE)

![图片卡片，含图片列表、框选、修改意见和操作按钮](https://raw.githubusercontent.com/EmiyaredA/dsh-ui-blocks/main/docs/preview.png)

## 先试一下

可以在 [GitHub Actions](https://github.com/EmiyaredA/dsh-ui-blocks/actions/workflows/check.yml) 打开最近一次成功的构建，下载 `ui-blocks-demo`，解压后直接打开 `ui-blocks-demo.html`。单文件内含全部七个示例和素材，运行时无需联网。同一页面的 `dsh-ui-blocks` 压缩包中是可安装的 `.tgz`。GitHub 下载构建产物需要登录。

从源码运行需要 Node.js 22.19+。预览不需要模型或 API 密钥。

```sh
git clone https://github.com/EmiyaredA/dsh-ui-blocks.git
cd dsh-ui-blocks
npm ci
npm run dev
```

打开 [本地预览](http://127.0.0.1:4173)。切换顶部示例，在「编辑 UI 声明」中修改 JSON。提交的消息会显示在卡片下方。预览仅模拟会话回传，上传的文件留在浏览器。只有「模板」示例中的「请 AI 改写」提供预设的更新结果。

| 示例 | 可以试的交互 |
| --- | --- |
| [图片](examples/gallery.json) | 切图、框选、移动和缩放，分别尝试请求 AI、拒绝和确认 |
| [表单](examples/batch.json) · [截图](https://github.com/EmiyaredA/dsh-ui-blocks/blob/main/docs/batch.png) | 逐项决定，最后把两张卡片合为一条消息 |
| [模板](examples/template.json) | 复用同一布局，切换结果、编辑意见、原位更新 |
| [音视频](examples/timeline.json) · [截图](https://github.com/EmiyaredA/dsh-ui-blocks/blob/main/docs/timeline.png) | 在 60 秒素材中标记 12–18 秒，回放并提交完整素材和标记 |
| [上传](examples/uploads.json) | 混用工作区素材和本地文件，选择、拖入、粘贴、替换、移除 |
| [HTML](examples/html.json) · [截图](https://github.com/EmiyaredA/dsh-ui-blocks/blob/main/docs/html.png) | 编辑标题，切换入场信息，实时更新邀请函 |
| [只读](examples/readonly.json) | 查看图片、播放音视频、查看时间表，不出现提交栏 |

## 安装到 DSH

已在 **DSH Web 0.2.2-rc.5** 验证，使用浏览器界面。先安装 DSH、Node.js 和 pnpm。在上面的源码目录运行 `npm pack`，它会自动构建。

```sh
npm pack
dsh plugin --profile web add "$PWD/dsh-ui-blocks-0.1.0.tgz"
dsh web
```

如果已有 `.tgz`，在文件所在目录从第二行开始。安装时 pnpm 需要能获取依赖。使用已经配置好的 DSH 模型，重新打开或刷新会话。若安装前已运行 DSH，请重启对应实例。

桌面用户先打开过一次 DeepSeek Harness Desktop 使它创建配置，再完全退出应用。安装到实际使用的 `desktop` 配置，完成后重新启动桌面端。这个入口依赖桌面端提供与 Web 相同的客户端扩展能力，尚未在桌面发行版验证。

```sh
dsh plugin --profile desktop add "$PWD/dsh-ui-blocks-0.1.0.tgz"
```

要卸载 Web 版，运行 `dsh plugin --profile web remove dsh-ui-blocks`。桌面版把 `web` 换成 `desktop` 并保持应用退出。卸载不会清空 DSH 会话、附件或浏览器已有的草稿。

## 在会话里使用

直接告诉 AI 需要的交互。可以先复制这一段。

> 请先调用 ui_blocks，参数为 {"op":"help"}。再用这个工具在会话里展示两张活动报名卡片，统一提交。第一张收集称呼、人数和到达时间，第二张选择导览偏好。每张都允许确认或跳过。展示后等我提交，再根据收到的实际字段汇总。

要测试媒体，在 DSH 中把这个仓库的根目录选作工作区，然后发送下面的消息。

> 请读取 examples/gallery.json，把它的内容作为 ui_blocks 的参数原样调用。用 [covers/hero] 说明该卡片，等我操作。如果收到 review 请求，先检查我选中的图和框选区域，再使用 update 更新原卡，保留当前字段 ID。

`ui_blocks` 会出现在 AI 的工具列表里，完整界面位于助手回复末尾。它没有独立侧栏。工具过程折叠时卡片仍可见。若没有显示，请先确认安装到了正在运行的 profile，并查看工具返回的错误说明。

### 最小可用声明

```json
{
  "op": "render",
  "id": "feedback",
  "title": "意见收集",
  "mode": "instant",
  "cards": [
    {
      "id": "note",
      "title": "有什么需要修改？",
      "blocks": [
        { "type": "textarea", "id": "comment", "label": "修改意见", "required": true }
      ],
      "actions": [
        { "id": "skip", "kind": "reject", "label": "跳过" },
        { "id": "save", "kind": "submit", "label": "提交" }
      ]
    }
  ]
}
```

AI 可在正文引用 `[feedback/note]`。输入和标记都先留在本地。逐项模式下提交会立即进入当前会话，批量模式下等统一提交。`request` 可在两种模式中发起一次中间请求。DSH 忙时自动排队，送达只表示消息进入会话。

### 数据边界

- 首版支持工作区相对路径、小型内嵌位图，以及用户主动提供的文件。工作区文件需要位于当前会话的工作区内。卡片不自动访问任意网络地址。
- 只有用户点选会发送内容的动作才上传相应的新素材。图像按 DSH 图片附件处理，可能自动校正方向、缩放或压缩。音视频作为完整文件上传，选区另行记录。能否理解附件内容取决于接收模型和可用工具。
- 草稿保存在当前浏览器的本地存储。普通字段、选择、标记和文件描述会保留。重启后需重新选择本地文件。密码和敏感字段不持久化、不回传。请勿用普通字段收集密钥。
- HTML 使用受限标签、样式和字段绑定。只有插件内置的隔离桥接脚本运行。所有发送按钮在外层卡片上，卡片没有执行任意工具或直接写入其他应用的权限。
- [协议与限制](docs/protocol.md) 列出了字段、错误处理、媒体范围、事件格式和恢复规则。

## 开发与验证

```sh
npm ci
npm run check
npm run test:browser
npm run test:offline
npm run test:dsh
npm run test:install
```

| 命令 | 内容 |
| --- | --- |
| `npm run check` | TypeScript 检查、单元测试、打包、生成类型和 JSON Schema |
| `npm run test:player` | 在真实 React／Chrome 中控制媒体播放承诺，核对改选段、取消、暂停、结尾与卸载的时序 |
| `npm run test:browser` | 在本地浏览器检查示例、草稿、媒体和 HTML 隔离 |
| `npm run demo:offline` | 生成 `.local/release/ui-blocks-demo.html`，可用浏览器直接打开 |
| `npm run test:offline` | 以文件方式加载单页，在阻断 HTTP 和 HTTPS 的环境中测试全部交互 |
| `npm run test:dsh` | 从源码构建，连接临时 DSH Web，使用本地模拟模型验证真实会话 |
| `npm run test:install` | 制作并检查安装包，在临时 DSH 配置中调用官方 CLI 安装，再运行会话验收 |

浏览器测试用 Playwright。默认检测 macOS 上的 Google Chrome，其他环境可用 `CHROME_PATH` 指向支持 H.264 和 AAC 的浏览器。DSH 测试要求 `dsh` 和 `pnpm` 在 PATH 中，可用 `DSH_BIN` 指向 CLI。测试创建独立 HOME 和 DSH_HOME，使用本地模拟模型与测试工作区，无需真实模型凭据。

`src/index.ts` 提供宿主工具和会话投影，`src/client.tsx` 挂接会话插槽，`src/protocol.ts` 校验声明并展开模板，`src/controller.ts` 管理草稿与投递，`src/transport.ts` 处理附件和会话消息。前端在宿主和本地预览中使用相同的 React 组件。构建后可从 `dsh-ui-blocks/protocol` 导入 `prepare`、`Declaration` 和组件类型，从 `dsh-ui-blocks/schema.json` 读取声明结构。

## English quick start

UI Blocks is a standalone conversation plugin for DeepSeek Harness. Agents use `ui_blocks` to render nested forms, reusable templates, annotated media and restricted HTML. Each action is explicitly initiated by the user. Changes go back to the originating session as one queued message per action or batch. The calling application owns business rules and side effects.

Run `npm ci` and `npm run dev` for the local playground. Run `npm pack` and then `dsh plugin --profile web add "$PWD/dsh-ui-blocks-0.1.0.tgz"` to install in the Web profile. Restart DSH Web and ask your agent to call `ui_blocks` with `{"op":"help"}`. For the bundled media examples, select the repository root as the DSH workspace. Tested against DSH Web 0.2.2-rc.5 with a local model fixture.

## 许可证

[MIT](LICENSE)。原创示例素材同样按 MIT 授权，见[生成说明](examples/media/README.md)。第三方组件的许可证见[依赖声明](THIRD_PARTY_NOTICES.md)。
