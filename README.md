<p align="center">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/hero-compact.svg">
    <img src="docs/assets/hero.svg" alt="dsh-sidenote：思路可以分岔，主线始终向前。划选批注、侧边聊天与结论回流。" width="100%">
  </picture>
</p>

<p align="center">
  为 <b>DeepSeek Harness</b> 加上侧边聊天与划选注释。<br>
  读到一个疑问，就在旁边聊透；有了结论，再带回正在推进的任务。
</p>

<p align="center">
  <a href="#安装">安装</a> ·
  <a href="#看看它如何工作">功能演示</a> ·
  <a href="docs/usage.md">使用指南</a> ·
  <a href="README_EN.md">English</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-sidenote"><img src="https://img.shields.io/npm/v/dsh-sidenote?color=3B5BFD&amp;label=npm" alt="npm version"></a>
  <a href="https://github.com/g-yixuan/dsh-sidenote/actions/workflows/ci.yml"><img src="https://github.com/g-yixuan/dsh-sidenote/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-60708E" alt="MIT license"></a>
</p>

![划选文字后可添加到对话或在侧边提问；同屏展示侧聊回答、待发送的批注与回流标签，以及已发送消息中的上下文气泡](docs/assets/workflow.jpg)

<p align="center"><sub>dsh-sidenote 0.7.2 · DSH 0.2.1-rc.2 · DeepSeek V4.1 Flash · 真实交互录制</sub></p>

## 安装

在已安装 DSH 的环境中执行：

```bash
dsh plugin --profile web add dsh-sidenote
```

打开 DSH Web，点击会话顶栏的 **「侧边」**，或划选一段回复开始。也可输入 `/side` 打开侧聊，用 `Alt+S` 切换主、侧输入焦点。

支持安装到 **DSH 0.3.x**，含 alpha、beta、RC 和正式版。需 Node.js `^24.22.3 || >=26.13.1`。Web 全量验收基线为 0.3.0-rc.1，0.3.0-alpha.1 通过基础检查。DSH 0.2.2 请固定 `dsh-sidenote@0.8.12`，0.2.1 固定 `0.8.2`。详见[兼容政策](docs/compatibility.md)。

源码另行适配 DSH NEXT 2.0.26-next 内置的 `0.2.3-alpha.4`，仅限该精确版本。npm 上的 0.8.13 不含这项适配。

## 一个任务，容得下更多思路

### 有疑问，在旁边聊透

评审方案时想追问一个细节，读代码时想弄清一种实现，都可以从当前对话开一个侧聊。**完整历史随 fork 保留**，不用再交代一遍背景。

### 有想法，直接落在原文上

划选主对话或侧聊中的一段回复，写下问题或修改意见。**原文和注释一起保留**，可累积多条，发送前预览、移除，正文草稿照常编辑。

读到「提示“未找到”，并给出放宽条件建议」，就选中这一句，追问「给一版可直接使用的空状态」。

### 有结论，带回正在做的事

点击侧聊回答操作栏右侧的「带回主对话」图标，**问题与回答成对带回**，出现在主输入框上方，随下一条消息送入主线。也可以整段回流，或将值得保留的侧聊保存为正式会话。

单轮和整段回流会带上这轮问题的选文、注解和文档摘录。只发批注也能保留提问前提。主线进展快照和先前带回的内容会从问题中剔除。

点击侧聊顶部的复制图标获取会话 ID，即可在其他会话中通过原生 `@` 引用侧聊。

## 看看它如何工作

**划选一句 → 带着上下文追问 → 把结论带回主线。**

![真实 Flash 演示：划选批注、悬浮查看与编辑、侧聊追问、图标回流，以及发送后的气泡内引用](docs/assets/demo.gif)

[观看清晰版 MP4](docs/assets/demo.mp4) · [查看静态截图](docs/assets/workflow.jpg)

<sub>2026-10-25 录制于 dsh-sidenote 0.7.2 / DSH 0.2.1-rc.2。以笔记搜索设计为例，真实调用官方 DeepSeek V4.1 Flash 生成回答；约 43 秒的录屏展示实际操作与完整回复过程。<a href="docs/assets/README.md">素材说明</a></sub>

## 用起来顺手的细节

| 你关心的事 | Sidenote 如何处理 |
|---|---|
| 同时探索几个问题 | 右栏可开多个独立侧聊标签，随时切换，也可重开已关闭的原会话。 |
| 之前聊过的内容 | 侧聊继承完整历史，默认折叠，按需展开。 |
| 侧聊的输入开销 | 普通首条问题尽量继承发送时的原始主线历史，保留可复用的缓存前缀；后续问题沿用已冻结的上下文。 |
| 熟悉的聊天体验 | 输入框与消息展示对齐原生体验，支持图片、工具卡和面板内审批。 |
| 一次有多处意见 | 多条注释可以一起发送，也能逐条预览和移除。 |
| 发不出去怎么办 | 发送失败保留注释与正文，便于重试。 |
| 刷新后继续 | 保留侧聊问答与上下文分区；侧栏未恢复时，可从 `/side` 重开。 |
| 不想让支线堆满列表 | 侧聊默认不进入会话列表和搜索，保存为正式会话后才列出。 |
| 结论值得长期保留 | 保存为正式会话，后续继续讨论。 |

首次发送前，主线新增的已记录消息优先按原生消息继承，尚未完成的输出以进展快照补充。带附件、原生引用、注释或回流的草稿，以及已执行命令或产生内容的侧聊，继续使用原会话与进展快照，保留内容和设置。缓存实际命中量由模型服务决定；新增问题、尚未缓存的输出、模型切换或压缩都可能产生未命中部分。

如果打开侧聊后主线改变了访问权限或审批策略，侧聊保留原会话与权限，继续使用进展快照。准备发送期间侧聊自身的模型、权限或内容发生变化时，会保留草稿并提示重新发送。

首次发送准备期间关闭侧聊，或无法保存会话切换时，不继续提交，原稿保留；已提交的消息不会因关闭面板而撤回。未交付且没有独立内容的失败候选会尝试归档并释放，不删除历史文件，也不自动归档已经展示过的旧侧聊。首次发送可能增加准备耗时，缓存命中也不会减少模型上下文占用。

官方侧栏中的 Markdown、纯文本／代码、带文本层的 PDF 和 Word／PPT 预览也可划选摘录，直接累积到主对话的「文档引用」，随下一条消息发送。保留文件来源和 PDF 页码，不在文档上留下角标；浏览器和扫描文档暂不支持。

已有侧聊时，文档划选工具条还会显示目标侧聊的标题。选择它可以把摘录加入该侧聊的待发内容，保留原草稿。目标变化时请重新划选。工作区内的引用保留相对路径，工作区外的绝对路径只显示文件名。

文档引用、聊天批注与侧边回流会合并为同一条消息中的统一引用块，保留完整内容，并区分文件来源、主线对话与侧边讨论。PDF／Office 的页码对应官方预览；旧消息仍可回看。

具体操作、恢复行为和划选范围见[使用指南](docs/usage.md)。

## 兼容与帮助

安装范围和已验证版本分别记录。日常 CI 检查单独指定的内核和已验证范围的两个端点，定期检查新增宿主。详见[兼容政策](docs/compatibility.md)。

启用 Sidenote 后，划选、侧聊和回流沿用 Sidenote 的交互。插件加载官方侧聊服务，临时接管官方侧聊入口，保留原配置。停用后，原先启用的官方侧聊可恢复。

遇到问题或有改进建议，欢迎[反馈](https://github.com/g-yixuan/dsh-sidenote/issues/new/choose)，附上 DSH 与插件版本、复现步骤或截图。

## 一起完善 Sidenote

欢迎补充使用反馈、复现问题、改进文档和提交代码，中文与 English 都可以。开发环境、命令和检查步骤见[贡献指南](CONTRIBUTING.md)。

[仓库维护](docs/maintaining.md) · [发布指南](docs/releasing.md) · [MIT License](LICENSE)
