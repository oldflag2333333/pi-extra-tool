# pi-extra-tool

把额外能力的**使用说明**从 Skill 分类中独立出来。全局安装一个小 Extension，按当前目录发现能力摘要，通过一个普通工具 `extra_tool` 按需读取指南。

不重写 CLI，不执行工具包里的脚本，不要求 codemode，不依赖 Skill 加载。

## 安装与使用

需要 Node 24+ 和 Pi 1.8.0+。

从 GitHub 安装：

```bash
pi install git:github.com/oldflag2333333/pi-extra-tool
```

安装后正常启动 `pi` 即可。测试时可禁用 Skills：

```bash
pi --no-skills
```

也可以只为一次会话临时加载，不写入日常配置：

```bash
pi -e git:github.com/oldflag2333333/pi-extra-tool --no-skills
```

本地开发：

```bash
git clone https://github.com/oldflag2333333/pi-extra-tool.git
cd pi-extra-tool
npm ci
pi -e . --no-skills
```

修改代码后 `/reload` 或重启 Pi。扩展本身不创建全局软链接，也不修改信任记录。

独立 agent-dir 有自己的扩展配置与 trust.json，不自动继承默认 agent-dir 的安装；如需使用，在对应 agent-dir 的 `settings.json` 的 `packages` 中另行引用本包。

## 工具定义

放在需要提供能力的目录下：

```text
project/
├── .pi/extra/tools/
│   ├── gitlab/
│   │   ├── TOOL.md
│   │   └── references/mr.md          # 可选的详细文档
│   └── jira/
│       └── TOOL.md
└── workspace/foo/
    └── .pi/extra/tools/
        └── project-helper/
            └── TOOL.md
```

`TOOL.md` 示例：

````markdown
---
name: gitlab
description: 查询和操作 GitLab MR、评论、分支、Pipeline 与 Job。
---

# GitLab

## 常用速查

```bash
gitlab-cli mr list --repo group/project --source feature/example
gitlab-cli mr get --repo group/project --mr 12
```

`mr list` 只查 opened MR，空列表不能证明已合并。

## 按需深入

MR 创建与评审：`extra_tool({name:"gitlab", document:"references/mr.md"})`。
````

- `name` 必须与目录名一致：小写字母/数字、以单个连字符分隔，最多 80 字符。
- `description` 是简短的能力描述，最多 300 字符，支持 YAML 引号和块字符串。
- 正文应像原来的 CLI Skill：**常用速查、可执行示例、必要约束、深入入口**，不要只有层层目录。
- 可以继续引用已有 CLI 的 `--help` / `--doc`，不强制把所有文档搬进这里。
- 本包的 `examples/gitlab/TOOL.md` 是一个不含凭证的示例，不自动加载。
- 扫描器不递归搜索工具目录内部；只识别每层 `.pi/extra/tools/<name>/TOOL.md`，不把 `SKILL.md` 当工具定义。
- `.pi/extra/tools/lib/` 是共享代码保留目录，扫描时跳过，不作为能力，也不因缺少 `TOOL.md` 报错。

## 发现和信任边界

使用 Pi 公开 API `ProjectTrustStore(getAgentDir()).getEntry(cwd)` 取得最近的已保存信任决定，**不维护第二份信任列表、不自动写 trust.json**。

1. 会话必须有效可信（`ctx.isProjectTrusted()` 为 true）。
2. 最近的已保存决定必须为允许；其路径就是扫描根。
3. 从规范化后的 cwd 一路向上，扫描每层 `.pi/extra/tools/`，包含信任根本身，到根即停；不在 `.git` 边界停止。
4. 不同名称合并；同名时离 cwd 最近的定义整体覆盖上层。更近定义无效时也不偷偷回退到旧定义，而是报告问题。
5. 最近决定为拒绝时，不跨过去找更上层允许。更深层显式允许可以成为新的信任根，只加载它自己范围内的内容。
6. 没有保存信任根时，即使 Pi 因 `--approve`、`defaultProjectTrust=always` 或“仅本次信任”允许当前会话，本扩展也**不推测父目录授权范围**。请先 `/trust` 保存合适的根，再 `/reload`。

例如 `project/` 已信任，从 `project/workspace/foo/` 启动，会扫描：

```text
project/workspace/foo/.pi/extra/tools/
project/workspace/.pi/extra/tools/
project/.pi/extra/tools/
```

如果另外显式信任过 `project/workspace/foo/`，它就成为更近的根，不再继承 `project/.pi/extra/tools/`。这正是“最近信任根”规则，不等同于始终沿用最大工作区根。

只存在 `.pi/extra/tools/` 不一定触发 Pi 自带的项目授权弹窗，因此需要显式保存根目录信任。扩展不会接管 `project_trust` 事件替用户批准。

## 渐进式披露

默认仅在 `<extra_tools>` 中注入名称和描述：

```text
- gitlab: 查询和操作 GitLab MR、评论、分支、Pipeline 与 Job。
- jira: 查询和管理 Jira 事项。
```

每个能力不会注册一套原生工具 Schema。整个扩展只注册一个小的 `extra_tool` 工具。

模型按语义选定名称后，普通工具调用：

```text
工具名：extra_tool
参数：{"name":"gitlab"}
```

或者，开启 codemode 时：

```js
return await tools.extra_tool({ name: "gitlab" });
```

返回选中指南的正文、来源文件和基准目录，不返回其他指南。codemode 得到的是 Markdown 字符串。

需要某份被引用文档时：

```js
return await tools.extra_tool({
  name: "gitlab",
  document: "references/mr.md",
});
```

无关键词搜索、无必须先遍历的 topic 目录、无全量操作 Schema。已经读过且仍适用的用法可以直接复用，不要求每轮重读。

## 工具结果展示

默认折叠为两行，不展开正文或长路径：

```text
extra_tool · gitlab-cli
✓ 已读取 · 43 行
```

默认 `TOOL.md` 不显示文件名；读取专题时显示 `extra_tool · gitlab-cli · references/mr.md`。行数根据实际返回的指南正文计算，包含空行，不含额外的来源信息；不从文档标题生成状态文案。

展开后使用 Pi 原生 Markdown 组件渲染标题、代码块、列表和表格，底部弱化显示来源路径。失败显示错误，不显示成功状态。界面展示与模型输入分离，模型仍收到完整 Markdown、来源文件与相对路径基准。

## 刷新与保护措施

- 启动与 `/reload` 时扫描目录、缓存名称和描述；普通模型回合不重复枚举目录。
- 每个回合/每次读取仍检查有效信任与最近保存决定；撤销信任或根变化后，旧目录不能继续被读取。
- 指南正文按需读取最新内容；名称/描述变化后要求 `/reload` 更新索引。新增、删除、同名覆盖变更也应 `/reload`。
- 不跟随 `.pi`、`extra`、`tools`、工具目录或文档路径中的软链接；cwd 可以是软链接，先解析为物理路径再判定信任根。这不影响扩展包本身的全局安装软链接。
- `document` 只接受选中工具目录内的相对 `.md` 路径，拒绝绝对路径、`..`、隐藏路径和脚本文件。
- 元信息只读取最多约 8 KiB 的文件头；单份完整文档上限 64 KiB。超限报错，不悄悄返回残缺操作说明。
- 目录最多 128 个候选能力，摘要最多 32768 字符；超限停止发现并提示，避免无界扩大上下文。
- 只读取文档，不自动 import/运行项目中的任何代码。
- 这些限制是资源发现边界，不是 OS 沙箱；已启用的 bash/read 仍遵循 Pi 自身的访问权限。受信任文档也不应包含凭证。

没有能力可加载时，不注入空 `<extra_tools>` 段。`extra_tool` 入口仍可报告缺失信任或未知名称的原因。显式禁用该工具时，其能力清单也不再注入。

## 开发和验证

需要 Node 24+ 和 Pi 1.8.0+。

```bash
npm ci
npm run typecheck
npm test
npm run smoke
npm run format:check
```

测试使用隔离临时目录与 trust.json：

- 多层归并、同名覆盖、最近 allow/deny、根边界和 Git 嵌套；
- 无保存根、会话拒绝、信任撤销/损坏、目录缓存与刷新；
- YAML 校验、大小限制、软链接和路径穿越；
- 真实 Pi 加载器、普通工具执行、正文按需披露；
- 真实 QuickJS/codemode 调用；
- `npm run smoke` 启动真实离线 Pi 子进程，按全局布局自动发现包，在 **codemode 未启用且 Skills 禁用**时验证 `extra_tool` 已注册且可直接调用。

不调用模型 API，不读取真实 token，不修改日常信任决定。

## 迁移现有 CLI Skill

本扩展不会自动搬迁或禁用旧 Skill。

逐个迁移时：把已验证的工具手册整理成 `<name>/TOOL.md`，保留原 CLI、`--help`/`--doc` 和测试。若移动了 CLI 脚本本体，先更新 PATH launcher 与相对依赖，再从 Skill 发现目录移除旧入口。不要仅移动 `SKILL.md` 就假定执行路径也已迁移。
