---
name: gitlab
description: 通过 GitLab API 读取和操作 MR、评论、分支、Pipeline 与 Job，查询运行记录和有界日志。
---

# GitLab

使用本机 `gitlab-cli`。这是指南，不执行任何操作。完整参数见 `gitlab-cli <资源> <动作> --help`；认证检查用 `gitlab-cli auth`。

需要预先安装对应 CLI，并通过其配置机制提供连接信息；此指南不包含凭证。

## 常用速查

```bash
# 按源分支查 opened MR；空列表不能证明已合并
gitlab-cli mr list --repo group/project --source feature/example

# 已有 IID 或 URL 时查精确状态
gitlab-cli mr get --repo group/project --mr 12

# 完整差异落盘，检查 overflow
gitlab-cli mr changes --repo group/project --mr 12 --output-file /tmp/mr.json

# 读取评审讨论
gitlab-cli comment list --repo group/project --mr 12

# 创建分支：显式指定基线
gitlab-cli branch create --repo group/project --branch feature/example --ref integration

# Pipeline 预检、追踪及有界日志
gitlab-cli pipeline preflight --project group/project --ref feature/example
gitlab-cli pipeline watch --project group/project --pipeline-id 123
gitlab-cli job trace-find --project group/project --job-id 456 --contains '[ERROR]'
gitlab-cli job trace-lines --project group/project --job-id 456 --start-line 350 --count 30
```

## 关键约束

- 按已授权任务执行写操作；写入结果不明确时先回读，不盲目重发。
- 退出码 0 不代表 Pipeline 成功，需要检查状态和 `uncertain` 字段。
- 同源/目标分支的已有 MR 应先查询；不能把“没有 opened MR”直接解释成“已合并”。

## 按需深入

| 场景 | 入口 |
|---|---|
| MR 创建、修改、关闭、diff、评论、行内评审、回复和解决讨论 | `gitlab-cli --doc mr` |
| 发布、追踪、取消、手动 Job、部署历史和日志 | `gitlab-cli --doc pipelines` |
| 外部连接配置 | `gitlab-cli --doc configuration` |
