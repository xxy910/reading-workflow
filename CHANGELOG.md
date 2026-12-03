# Changelog

## 1.1.0

- Start with one region named **Reading**, with no folder paths prefilled on fresh installs. Legacy scan scopes, tags, prefixes, and folder bindings migrate into this region.
- Add settings and sidebar tabs, independent tag prefixes, and automatic sidebar switching when you open a note in another region. Sidebar switching leaves the settings tab selected.
- Add an explicit `npm run build:local` package with ID `reading-workflow-multi` in `dist/local/reading-workflow-multi/`. It has independent commands, a panel view, and settings; it never reads or copies the official plugin's `data.json`. The official build and Release assets keep ID `reading-workflow`.
- The local package enters read-only mode when the original plugin is enabled or its state cannot be verified. Browsing, region switching, and its own settings remain available; note writes resume only after the original plugin is confirmed disabled.
- 默认提供一个「阅读」区域，新安装时不预填文件夹路径。旧版扫描范围、标签、前缀和目录绑定迁移到该区域。
- 设置与右侧栏支持区域页签，各区域独立管理标签前缀。打开其他区域的笔记时，右侧栏自动跟随，设置页仍停留在当前编辑的页签。
- 新增 `npm run build:local`，产物位于 `dist/local/reading-workflow-multi/`，使用独立 ID、命令、面板和设置，不读取或复制正式插件的 `data.json`。正式构建和 Release 资源继续使用 `reading-workflow`。
- 原版启用或状态无法确认时，本地包进入只读模式；仍可浏览、切换区域和修改自身设置，确认原版停用后才恢复写入笔记。

## 1.0.2

- Community review completed with **Satisfactory** and no errors; 16 advisory items remain. The release is published, but directory inclusion is still pending.
- Replace the settings section's direct `<h2>` element with Obsidian's setting heading component, resolving the community review error while keeping the same visual hierarchy.
- Override the native heading container with local `.rsp-section-title` styles so it stays plain text without the default background capsule, padding, or border.
- 社区审核已完成，结论为 **Satisfactory**，无 Error，剩余 16 条建议项；Release 已发布，但社区目录收录仍在等待合并。
- 将设置页板块标题改为 Obsidian 原生设置标题组件，修复社区审核 Error；再用局部 `.rsp-section-title` 样式移除默认标题胶囊、内边距和边框，保持原有纯文字视觉层级。

## 1.0.1

- Rename the plugin to **Reading Workflow** and use the available `reading-workflow` plugin ID. The repository URL and existing `ReadFlow_` tag/folder defaults are unchanged, so existing notes and settings keep working.
- 将插件正式更名为 **Reading Workflow**（中文界面为「阅读工作流」），并使用可用的 `reading-workflow` 插件 ID。仓库地址及现有 `ReadFlow_` 标签、文件夹默认值保持不变，已有笔记和设置可继续使用。

## 1.0.0

- First public release of ReadFlow: Reading Workflow.
- Folder bindings decide each note's reading stage; saving a binding syncs existing notes immediately, and new, moved, or externally updated notes follow the same rule.
- Switching a stage updates the YAML status tag, removes replaced status tags, and moves the note to the stage's folder when the destination exists.
- Custom stages, panel labels, tag prefix, scan scope, drag ordering, desktop status bar, and mobile layouts are included.
- 首个公开版本。目录绑定决定阅读状态，保存绑定后立即同步已有笔记，新建、移入和外部修改同样按目录同步。切换状态会更新 YAML 标签、移除被替换的旧状态标签，并在目标目录存在时移动笔记。包含自定义状态、工作区名称、标签前缀、扫描范围、拖拽排序、桌面状态栏与移动端布局。

## 1.0.0-beta.12

- Remove the Unmarked group from the workspace. Notes outside every bound status folder no longer appear in a group, a status pill, or the status bar totals; the current note card still offers the status switch buttons.
- Keep workflow initialization in Settings only. The workspace no longer shows the first-use card or the compact Initialize row at the top or bottom.
- Merge Interface & display into one bordered container card: rows share the same width, 46 px height, centered controls, one font size, and 1 px separators instead of separate shadowed rows. The Initialize row now uses the same row structure as the other three.
- 工作区去掉「未标记」分组：未归入任何状态目录的笔记不再出现在分组、状态胶囊和状态栏统计中，当前笔记卡片仍可直接切换状态。初始化入口只保留在设置页，工作区不再显示首次使用卡片或顶部/底部的初始化行。
- 「界面与显示」合并为一张带边框的容器卡片：四行等宽、等高 46 px、控件垂直居中、字号统一，行间只用 1 px 细线分隔，不再每行单独成卡；初始化行改为与其余三行相同的行结构。

## 1.0.0-beta.11

- Retire replaced status tags. Changing a prefix, renaming a tag, deleting a status, or restoring defaults removes the old configured status tag from bound notes instead of accumulating a new tag. Unrelated tags, properties, and Markdown content are preserved.
- Expand all three default statuses by default and keep the Unmarked group collapsed. Moving `ReadFlow_阅读工作流` (or an ancestor) updates the workflow root, every state folder binding, and the scan scope together.
- Replace the custom help popup with Obsidian's native right-side tooltip; clicking the question mark shows the same explanation as a Notice. The tooltip no longer covers any input.
- Render Interface & display as normal native setting rows and place a compact Initialize row directly below it.
- 替换被修改的状态标签：改前缀、改标签、删除状态或恢复默认后，旧状态标签会从绑定目录的笔记中移除，不再叠加；无关标签、属性和正文保留。三个默认状态默认展开，「未标记」组默认收起。移动 `ReadFlow_阅读工作流` 或其上级目录时，工作流根目录、全部状态目录绑定和扫描范围同步更新。问号改用 Obsidian 原生右侧提示，点击时以 Notice 显示说明，不再遮挡输入框。界面与显示改为原生设置行，初始化入口压缩为下方一行。

## 1.0.0-beta.10

- Use `ReadFlow` as the default YAML tag prefix. Move workspace label help to the right and keep it from intercepting field clicks.
- Place workflow initialization at the top before first setup and at the bottom thereafter. Require explicit confirmation before restoring the three default statuses, tags, and numbered folder bindings.
- YAML 默认标签前缀改为 `ReadFlow`。工作区名称说明移到右侧，避免挡住编辑框。初始化入口首次置顶，完成后放到底部，二次确认后恢复三个默认状态及目录绑定。

## 1.0.0-beta.9

- Use the concise default states “待读 / 在读 / 归档” and “To Read / Reading / Archived”.
- Name the workflow root `ReadFlow_阅读工作流`. Prefix generated child folders with two-digit numbers based on status order; keep numbers out of workspace labels and buttons.
- 默认工作区状态改为「待读 / 在读 / 归档」。根目录定为 `ReadFlow_阅读工作流`，子文件夹按状态配置顺序加两位编号，按钮与分组名称不带编号。

## 1.0.0-beta.8

- Add first-use guidance and a one-click setup for `redflow.阅读工作流`. After setup, adding a status creates and binds a new subfolder.
- Restore localized labels and tags for recognized legacy defaults. Ambiguous folder bindings pause sync and appear under Unmarked, with the cause shown in settings.
- 首次打开工作区可一键建立 `redflow.阅读工作流`。初始化后，新增状态会自动建立并绑定子文件夹。识别旧版默认英文标签并按界面语言更新，重复绑定的笔记归入「未标记」，并在设置中提示原因。

## 1.0.0-beta.7

- Determine reading status from the most specific bound folder in scan scope. Sync existing notes when a binding is saved and reconcile new, moved, externally edited, and previously missed notes.
- Move notes to an existing destination before syncing YAML. Keep unrelated tags, properties, and Markdown content. Retry temporary write failures and preserve both files if a destination name collides.
- Reject new duplicate bindings and pause ambiguous legacy mappings until they are resolved. Keep the preview ID and existing settings.
- 改为目录决定阅读状态，保存绑定后自动同步存量及后来进入的笔记。工作区切换先移动文件再同步 YAML。重叠目录取最具体路径，旧配置中的重复绑定暂停同步。

## 1.0.0-beta.6

- Add consistent settings gutters and explain the folder-only scan scope above its picker.
- Use localized workspace labels and generated YAML tags with the `readflow_` prefix. Prefix changes and renames update generated tags while preserving manually edited tags.
- Create and save localized destination folders when every status has no folder. Report errors and keep automatic note movement off by default.
- 设置页增加统一留白，扫描范围默认全库。区分工作区名称和 YAML 标签，默认按 `readflow_` 与名称生成标签，手动标签保持原值。所有状态均未绑定时创建并保存本地化目标目录。

## 1.0.0-beta.5

- Put scan scope first. Scan the whole vault when no folders are selected, or only the selected folders and their subfolders.
- Separate YAML tags from display names. Leave a display name empty to show the full tag.
- Align settings text under host themes and keep controls compact on narrow screens. Show language options in their native names and fall back to English outside Simplified Chinese.
- 扫描范围移到首位，仅按所选文件夹筛选。YAML 标签与展示名分开，展示名留空时显示完整标签。加固左对齐，跟随模式仅为简体中文启用中文界面。

## 1.0.0-beta.4

- Adopt `readflow` and the ReadFlow: Reading Workflow name. Localize the panel, settings heading, and command prefixes.
- Use `待读`, `在读`, and `归档` for fresh installations. Preserve existing saved state tags.
- Publish bilingual README and requirements text and verify the default workflow in the simulated sidebar and settings. Keep the installed preview ID `reading-status-preview` and manifest version `1.0.0`.
- 将正式 ID 定为 `readflow`，中文名为「ReadFlow · 阅读工作流」。新装默认「待读 / 在读 / 归档」，保留已保存状态。同步中英文文档与面板和设置连屏预览。

## 1.0.0-beta.3

- Show each reading state in a compact two-row layout with its tag, color, default expansion, and folder controls.
- Reorder states from the left handle using a mouse, touch, or the arrow keys. Save the order immediately and refresh the sidebar.
- Show the bound folder as a removable chip and keep the delete control disabled when only one state remains.

## 1.0.0-beta.2

- Replace the three fixed states with an ordered list of custom states. Each state has one tag, a color, an optional folder, and a default expansion setting.
- Read state from YAML tags and let users resolve conflicts by selecting a target state. Remove legacy alias recognition.
- Move notes to their target state's folder when enabled, and include bound folders in the scan automatically.
- Group settings into three sections. Provide one command to pick any configured state and compact multi-state controls in the sidebar.
- Migrate saved main tags and folder assignments without editing existing notes. Keep the independent preview installation.

## 1.0.0-beta.1

- Initial preview with three fixed states, legacy tag aliases, inbox and archive destinations, scope filters, and a mobile sidebar.
