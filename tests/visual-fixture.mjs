import { open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const archive = await open(process.env.READFLOW_OBSIDIAN_ASAR ??
  join(process.env.APPDATA, "obsidian", "obsidian-1.15.1.asar"), "r");
let obsidianCss;
try {
  const header = Buffer.alloc(16);
  await archive.read(header, 0, header.length, 0);
  const index = Buffer.alloc(header.readUInt32LE(12));
  await archive.read(index, 0, index.length, 16);
  const { size, offset } = JSON.parse(index.toString()).files["app.css"];
  const css = Buffer.alloc(size);
  await archive.read(css, 0, size, 8 + header.readUInt32LE(4) + Number(offset));
  obsidianCss = css.toString("utf8");
} finally {
  await archive.close();
}

const [host, modernJs, modernCss] = await Promise.all([
  readFile("tests/visual-host.js", "utf8"),
  readFile("dist/main.js", "utf8"),
  readFile("dist/styles.css", "utf8"),
]);

await writeFile("dist/visual.html", `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reading Workflow visual verification</title><style>${obsidianCss}</style><style>
* { box-sizing:border-box; }
body { margin:0; color:var(--text-normal); background:var(--background-secondary); }
.host-panels { display:flex; align-items:flex-start; }
.host-pane { width:460px; max-width:100%; min-width:0; }
.host-status { display:none; }
#settings-pane { display:none; }
.host-settings-mode #settings-pane { display:grid; place-items:center; height:100dvh; }
.host-settings-mode .host-panels { display:none; }
.host-overview { display:grid; grid-template-columns:minmax(0, 390px) minmax(0, 820px); justify-content:center; }
.host-overview #settings-pane { display:block; }
#settings-pane .modal { width:min(100%, 960px); height:min(calc(100dvh - 32px), 940px); max-width:none; max-height:none; padding:0; }
#settings-pane .modal-content { height:100%; }
#settings-pane .vertical-tab-content-container { min-width:0; }
#settings-pane .host-plugin-list { overflow-y:scroll; }
.host-plugin-list .vertical-tab-nav-item-title { white-space:nowrap; }
.host-plugin-list .vertical-tab-nav-item { min-width:0; }
.host-overview #settings-pane .vertical-tab-header { display:none; }
@media (max-width:500px) {
  #settings-pane .modal { height:100dvh; border:0; border-radius:0; }
  #settings-pane .vertical-tab-header { flex-basis:34px; min-width:34px; max-width:34px; }
  #settings-pane .host-plugin-list { padding-inline:0; }
  #settings-pane .host-plugin-list .vertical-tab-nav-item { padding-inline:4px; }
  #settings-pane .vertical-tab-header-group-title { display:none; }
  #settings-pane .host-plugin-list .vertical-tab-nav-item { justify-content:center; }
  #settings-pane .host-plugin-list .vertical-tab-nav-item-title { display:none; }
  #settings-pane .host-plugin-list .vertical-tab-nav-item::before { content:"·"; color:var(--text-muted); }
  #settings-pane .host-plugin-list .vertical-tab-nav-item.is-active::before { content:"R"; color:var(--text-normal); }
  #settings-pane .vertical-tab-content { padding-block:18px 24px; }
  .is-phone #settings-pane .vertical-tab-header { display:none; }
}
.host-overlay { position:fixed; inset:0; background:#19182165; display:grid; place-items:start center; padding:12vh 16px 16px; z-index:9; }
.host-dialog { width:min(440px,100%); max-height:75vh; overflow:auto; padding:15px; background:var(--background-primary); border:1px solid var(--background-modifier-border); border-radius:8px; }
.host-dialog h2:empty { display:none; }
.host-dialog input, .host-options button { width:100%; }
.host-options { display:grid; gap:4px; margin-top:8px; }
.host-options button { text-align:left; }
${modernCss}
</style></head><body class="styled-scrollbars">
<main class="host-panels"><div class="host-pane"><div id="new"></div></div></main>
<div class="host-status"></div>
<main id="settings-pane">
  <div class="modal mod-settings">
    <div class="modal-content vertical-tabs-container">
      <nav class="vertical-tab-header" aria-label="设置导航">
        <div class="vertical-tab-header-group-container host-plugin-list">
          <div class="vertical-tab-header-group">
            <div class="vertical-tab-header-group-title">设置</div>
            <div class="vertical-tab-header-group-items">
              ${["常规", "编辑器", "文件与链接", "外观", "快捷键", "核心插件", "社区插件"].map((name) => `
                <div class="vertical-tab-nav-item"><span class="vertical-tab-nav-item-title">${name}</span></div>`).join("")}
            </div>
          </div>
          <div class="vertical-tab-header-group">
            <div class="vertical-tab-header-group-title">社区插件</div>
            <div class="vertical-tab-header-group-items" data-section="community-plugins">
              <div class="vertical-tab-nav-item is-active"><span class="vertical-tab-nav-item-title">Reading Workflow</span></div>
              ${Array.from({ length: 42 }, (_, index) => `
                <div class="vertical-tab-nav-item"><span class="vertical-tab-nav-item-title">插件 ${String(index + 1).padStart(2, "0")}</span></div>`).join("")}
            </div>
          </div>
        </div>
      </nav>
      <div class="vertical-tab-content-container"><div id="settings" class="vertical-tab-content"></div></div>
    </div>
  </div>
</main>
<script>${host}</script>
<script>
const newModule = { exports: {} };
(function (module, require) { ${modernJs}\n})(newModule, window.require);
window.mountReadingStatus(newModule.exports.default).catch((error) => {
  document.body.dataset.error = error.stack;
  console.error(error);
});
</script></body></html>`);
