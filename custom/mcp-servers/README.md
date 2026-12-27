# WuLi 个人工作台标准 MCP Server

零外部依赖的 stdio JSON-RPC 2.0 MCP Server（[wuli-mcp.ts](wuli-mcp.ts)），将你的 **知识库、双时序记忆、视频创作画布与行动中心总账** 暴露给任意 MCP 客户端（Cursor / Claude Code / Antigravity 等）。

## 提供工具

| 工具名 | 功能 |
| :--- | :--- |
| `wuli_workbench_overview` | 读取今日概览、省 Token 总账、7 天调用账本与系统健康 |
| `wuli_search` | 跨 KB / 画布 / 角色库 / 素材 / 记忆统一检索 |
| `wuli_kb_search` | 按关键词检索个人知识库段落（带预算裁剪） |
| `wuli_mem_search` | 检索当前生效的双时序长期记忆 |
| `wuli_mem_add` | 写入双时序规则（同主题键自动覆盖并保留演化链） |
| `wuli_canvas_list` | 列出视频画布项目与镜头统计 |
| `wuli_canvas_create_storyboard` | 新建画布项目并创建分镜与旁白节点 |

## 客户端配置示例

```json
{
  "mcpServers": {
    "wuli-workbench": {
      "command": "node",
      "args": ["--import", "tsx/esm", "d:/LB/self/deepseek-harness/custom/mcp-servers/wuli-mcp.ts"],
      "env": {
        "WULI_DATA_ROOT": "d:/LB/self/deepseek-harness/custom/.dsh-dev"
      }
    }
  }
}
```
