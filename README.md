# ReadFlow: Reading Workflow

[English](#overview) · [简体中文](#中文)

## Overview

**ReadFlow: Reading Workflow** gives your vault a workspace for tracking saved articles and clipped notes. Bind a folder to a reading stage and ReadFlow syncs the YAML status tag for notes in that folder and its subfolders. Switch stages from the workspace or move a note in Obsidian to update its reading status.

### Key features

| Feature | What you can do |
| --- | --- |
| Reading progress and one-click switching | See grouped notes and counts in the sidebar. Switch a note’s state with one click or use the state picker in the command palette. |
| Synced YAML tags and folder moves | Move a note to the chosen stage’s existing folder, then sync the status tag while keeping unrelated tags, properties, and Markdown content. Changing a prefix, tag, or state removes the replaced status tag instead of accumulating it. |
| Custom reading stages | Start with `待读` (To read), `在读` (Reading), and `归档` (Archived). Set display names independently of YAML tags, choose colors, and drag to reorder any number of stages. |
| Folder binding rules | The deepest matching folder wins. Duplicate bindings are rejected, and ambiguous legacy bindings are flagged until corrected. Moving the workflow root updates all descendant state-folder bindings and the scan scope. |
| Flexible scan scope | Scan the whole vault by default, or select folders to scan only those folders and their subfolders. |
| Desktop and mobile, in two languages | Use the compact sidebar on desktop and mobile. Follow Obsidian’s language or choose English or Simplified Chinese. |

### Development and visual verification

Use Node.js 22 and run `npm ci` followed by `npm run check`. This runs the official Obsidian lint rules, TypeScript, unit tests, and esbuild. The release assets are `main.js`, `manifest.json`, and `styles.css` at the repository root; `dist/` is a local build copy for the visual fixture. The release workflow builds, attests, and byte-compares those assets for tags matching the manifest version. Local preview installations use the separate `reading-status-preview` ID.

After building, run `node tests/visual-fixture.mjs`. The fixture loads the local Obsidian 1.15.1 stylesheet and uses synthetic notes. Set `READFLOW_OBSIDIAN_ASAR` if the archive is installed outside the default Windows location. Open Playwright with `playwright-cli -s=reading-ui open about:blank --browser=msedge --headed` so scrollbars render. Run `playwright-cli -s=reading-ui run-code --filename=tests/visual-beta12.js` to measure the layout and save screenshots to `output/playwright/`.

## 中文

### ReadFlow · 阅读工作流

无论收藏多少文章，都能快速管理阅读进度并一键切换阅读状态，同步更新 YAML 状态标签并自动转移到对应文件夹。

ReadFlow 按笔记所在的绑定目录展示状态和数量。保存绑定后同步目录及子目录中的已有笔记，之后移入或创建的笔记也会自动同步。在工作区点选状态时，笔记先移到对应目录，再更新 YAML 标签。

| 核心功能 | 使用方式 |
| --- | --- |
| 快速查看进度与一键切换 | 在侧边栏查看状态分组和数量，点选状态即可切换，也可通过命令面板选择状态。 |
| 同步 YAML 标签与文件夹 | 切换时先移动到已绑定的目标目录，再替换状态标签，保留无关标签、属性和 Markdown 正文。修改前缀、标签或状态时，旧状态标签会被替换而不是叠加。 |
| 自定义多阶段工作流 | 默认「待读 / 在读 / 归档」，可独立设置 YAML 标签和展示名，支持新增状态、自选颜色和拖拽排序。 |
| 目录绑定规则 | 重叠目录按最具体路径判定。重复绑定会被拦截，旧配置中的歧义目录暂停同步并提示。移动工作流根目录时，全部子目录绑定和扫描范围同步跟随。 |
| 灵活设置扫描范围 | 默认扫描全库，选择文件夹后只扫描所选文件夹及其子目录。 |
| 桌面、移动端与双语界面 | 适配桌面和手机窄屏，可跟随 Obsidian 语言，或手动选择简体中文和英文。 |

### 开发与视觉验收

使用 Node.js 22，依次运行 `npm ci` 和 `npm run check`，执行官方 Obsidian ESLint、TypeScript、单元测试和构建。发布产物为仓库根目录的 `main.js`、`manifest.json` 和 `styles.css`；`dist/` 仅作为视觉夹具使用的本地副本。发布流程在标签与安装清单版本一致时构建、签署并逐字节比对这三个产物。本地预览沿用独立 ID `reading-status-preview`。

构建后运行 `node tests/visual-fixture.mjs`。夹具加载本机 Obsidian 1.15.1 样式和样例笔记。若安装包位于 Windows 默认位置之外，可用 `READFLOW_OBSIDIAN_ASAR` 指定。运行 `playwright-cli -s=reading-ui open about:blank --browser=msedge --headed` 以显示原生滚动条，再运行 `playwright-cli -s=reading-ui run-code --filename=tests/visual-beta12.js` 测量布局并生成 `output/playwright/` 内的截图。更多细节见[功能需求说明书](docs/功能需求说明书.md)。
