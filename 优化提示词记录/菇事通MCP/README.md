# 菇事通 MCP（源码只读检索）

基于「壹朵蘑菇办公系统（菇事通）」四个工作区源码构建的本地 MCP 服务。给 AI 助手提供只读的文件检索、读取、目录浏览能力，避免每次重新摸索项目结构。

## 覆盖范围

| 项目 ID | 内容 | 默认路径 |
|---|---|---|
| `desktop` | 桌面端 + 网页端（Electron / Vite / React） | `G:\工作台源码\app_17afy5etntq` |
| `mobile` | 手机网页端 / App（Expo / React Native） | `G:\工作台源码\mogu-mobile` |
| `miniapp` | 微信小程序（原生） | `G:\工作台源码\菇事通-小程序项目` |
| `docs` | 文档与优化提示词 | `G:\工作台源码\优化提示词记录` |

## 安装

```powershell
cd "G:\工作台源码\优化提示词记录\菇事通MCP"
npm install
node server.mjs
```

`node server.mjs` 启动后会在 stderr 打印 `[gushitong-mcp] ready`，等待 MCP 客户端通过 stdio 连接（直接运行不会退出，按 Ctrl+C 结束）。

## 在 MCP 客户端中配置

把下面配置加入客户端的 MCP 配置（Trae / Claude Desktop / Cursor 等形态类似）：

```json
{
  "mcpServers": {
    "gushitong": {
      "command": "node",
      "args": ["G:\\工作台源码\\优化提示词记录\\菇事通MCP\\server.mjs"],
      "env": {}
    }
  }
}
```

如果项目不在 `G:\工作台源码`，用环境变量覆盖父目录：

```json
{
  "mcpServers": {
    "gushitong": {
      "command": "node",
      "args": ["G:\\工作台源码\\优化提示词记录\\菇事通MCP\\server.mjs"],
      "env": { "GUSHITONG_BASE": "D:\\你的工作台源码" }
    }
  }
}
```

## 工具列表

| 工具 | 用途 |
|---|---|
| `get_project_overview` | 读取 `AGENTS.md`（架构、四端、命令、部署、坑） |
| `list_projects` | 四个项目根目录是否存在、顶层条目 |
| `list_modules` | 各端关键模块目录（pages / services / data 等） |
| `search_code` | 跨项目关键字 / 正则搜索，返回文件:行号 + 命中行 |
| `read_file` | 读取工作区内文件，支持起止行 |
| `list_dir` | 树形浏览目录，深度 1–3 |
| `find_files` | 按文件名通配符（`*`、`?`）查找 |
| `get_business_rules` | 读取 `.workbuddy/memory/MEMORY.md` 业务口径 |

### 调用示例

```json
{ "query": "company_notices", "project": "desktop", "extension": ".ts" }
```

```json
{ "path": "src/pages/CompanyNoticePage/CompanyNoticePage.tsx", "project": "desktop", "start_line": 1, "end_line": 120 }
```

## 安全边界

- **只读**：不写文件、不执行项目脚本、不访问数据库。
- **路径白名单**：`read_file` / `list_dir` 只能访问上表四个根目录内的文件，越界直接报错。
- **忽略重目录**：`node_modules`、`.git`、`dist`、`.expo`、`uploads`、`logs` 等不参与搜索。
- **体积限制**：单个搜索文件 ≤ 2MB，单次读取文件 ≤ 5MB，单轮扫描 ≤ 30000 个文件。
- 日志只写 stderr，不污染 MCP stdio 协议。

## 常见问题

**Q：搜索结果里中文显示成乱码？**
A：文件按 UTF-8 读取。若项目里存在 GBK 文件（历史脚本），该文件内容可能显示异常，属预期。

**Q：改了源码后要重启 MCP 吗？**
A：不需要。每次工具调用都是实时读盘，没有缓存索引。

**Q：手机端 / 小程序也能搜到吗？**
A：可以。`search_code` 不传 `project` 时默认搜索全部四个工作区；用 `project` 可限定。
