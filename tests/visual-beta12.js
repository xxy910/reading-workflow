async (page) => {
  const errors = [];
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const prepare = async (target) => {
    target.on("pageerror", (error) => errors.push(error.message));
    await target.route("https://reading-status.test/", (route) =>
      route.fulfill({ path: "dist/visual.html", contentType: "text/html; charset=utf-8" }));
    await target.route("https://reading-status.test/?**", (route) =>
      route.fulfill({ path: "dist/visual.html", contentType: "text/html; charset=utf-8" }));
  };
  const visit = async (target, view) => {
    await target.goto(`https://reading-status.test/?view=${view}`);
    await target.evaluate(() => sessionStorage.clear());
    await target.reload();
    await target.locator('body[data-ready="true"]').waitFor();
    await target.evaluate(() => document.fonts.ready);
  };
  const shot = (target, name) =>
    target.screenshot({ path: `output/playwright/v110-${name}.png`, animations: "disabled" });
  const scrollToBottom = (target) => target.evaluate(() => {
    for (const element of [document.querySelector("#settings"), document.querySelector("#settings-pane .vertical-tab-container")]) {
      if (element) element.scrollTop = element.scrollHeight;
    }
  });
  const panelFacts = (target) => target.evaluate(() => {
    const panel = document.querySelector(".rsp-panel");
    const rows = [...panel.querySelectorAll(".rsp-row")];
    return {
      groups: [...panel.querySelectorAll(".rsp-group-title")].map((node) => node.textContent),
      groupKeys: [...panel.querySelectorAll(".rsp-group")].map((node) => node.getAttribute("data-group")),
      openGroups: [...panel.querySelectorAll(".rsp-group[open] .rsp-group-title")].map((node) => node.textContent),
      rows: rows.length,
      rowHeights: rows.slice(0, 4).map((row) => Math.round(row.getBoundingClientRect().height)),
      unmarkedText: panel.textContent.includes("未标记"),
      setupNodes: panel.querySelectorAll(".rsp-workflow-setup, .rsp-workflow-compact").length,
      setupText: panel.textContent.includes("初始化"),
      overflow: panel.scrollWidth - panel.clientWidth,
      rowOverflow: rows.map((row) => row.scrollWidth - row.clientWidth).filter((value) => value > 0).length,
      statusBar: document.querySelector(".host-status")?.textContent ?? "",
      statusBarDetails: document.querySelector(".host-status button")?.getAttribute("title") ?? "",
      regionOptions: [...panel.querySelectorAll(".rsp-region-tab")].map((tab) => tab.textContent),
      activeRegion: panel.querySelector('.rsp-region-tab[aria-pressed="true"]')?.textContent ?? "",
      regionManagement: panel.querySelectorAll(".rsp-add-region, .rsp-region-edit").length,
      readOnly: Boolean(panel.querySelector(".rsp-readonly-notice")),
      actionButtons: panel.querySelectorAll(".rsp-mark, .rsp-current-status-actions button, .rsp-btn-delete").length,
    };
  });
  const settingsFacts = (target) => target.evaluate(() => {
    const pane = document.querySelector("#settings");
    const setup = pane.querySelector(".rsp-workflow-compact");
    const rows = [...pane.querySelectorAll(".setting-item")];
    const displayIndex = rows.findIndex((row) => row.textContent.includes("工作区显示删除按钮"));
    const card = pane.querySelector(".rsp-interface-card");
    const cardRows = card ? [...card.querySelectorAll(".setting-item")] : [];
    const boxes = cardRows.map((row) => row.getBoundingClientRect());
    return {
      sections: [...pane.querySelectorAll(":scope > .rsp-setting-section > .rsp-section-title .setting-item-name")]
        .map((node) => node.textContent),
      setupText: setup?.querySelector("button")?.textContent,
      setupAfterDisplay: displayIndex >= 0 && rows.indexOf(setup) > displayIndex,
      cardRows: cardRows.length,
      cardRowHeights: boxes.map((box) => Math.round(box.height)),
      cardRowAligned: boxes.length > 0 && boxes.every((box) =>
        Math.abs(box.left - boxes[0].left) < 1 && Math.abs(box.right - boxes[0].right) < 1),
      cardRowFlat: cardRows.every((row) => {
        const style = getComputedStyle(row);
        return style.backgroundColor === "rgba(0, 0, 0, 0)" && parseFloat(style.borderRadius) === 0;
      }),
      paneOverflow: pane.scrollWidth - pane.clientWidth,
      regionRows: pane.querySelectorAll(".rsp-region-tab").length,
      regionNames: [...pane.querySelectorAll(".rsp-region-tab")].map((tab) => tab.textContent),
      addRegion: pane.querySelector(".rsp-add-region")?.getAttribute("aria-label") ?? "",
    };
  });

  await prepare(page);
  await page.setViewportSize({ width: 1440, height: 940 });
  await visit(page, "settings");
  const settings = await settingsFacts(page);
  check(settings.sections.join("|") === "阅读区域|扫描范围|状态配置|界面与显示", `Section order: ${settings.sections}`);
  check(settings.regionRows === 1, `Region rows: ${settings.regionRows}`);
  check(settings.regionNames.join("|") === "阅读", `Region names: ${settings.regionNames}`);
  check(settings.addRegion.includes("新增区域"), `Add region: ${settings.addRegion}`);
  check(settings.setupText === "初始化", `Initialize button: ${settings.setupText}`);
  check(settings.setupAfterDisplay, "Initialize row is not below Interface & display");
  check(settings.cardRows === 4, `Interface card rows: ${settings.cardRows}`);
  check(settings.cardRowAligned, "Interface rows are not aligned");
  check(settings.cardRowHeights.every((height) => height === settings.cardRowHeights[0]),
    `Interface row heights: ${settings.cardRowHeights}`);
  check(settings.cardRowFlat, "Interface rows still render as separate cards");
  check(settings.paneOverflow <= 0, `Settings overflow: ${settings.paneOverflow}`);
  await shot(page, "settings");
  await page.locator(".rsp-add-region").click();
  await page.locator('#settings .rsp-region-tab[aria-pressed="true"]').filter({ hasText: "新增区域" }).waitFor();
  check(await page.locator("#settings .rsp-region-tab").count() === 2, "Adding a region did not persist");
  check(await page.evaluate(() => window.readingStatus.stored.regions.every(
    (region) => !region.workflowFolder && !region.includeFolders.length && region.states.every((state) => !state.folder))),
    "A new region has a preset path");
  await page.locator("#settings .rsp-region-edit summary").click();
  const addedName = page.locator("#settings .rsp-region-edit input");
  await addedName.fill("论文");
  await addedName.press("Enter");
  await page.locator('#settings .rsp-region-tab[aria-pressed="true"]').filter({ hasText: "论文" }).waitFor();
  await page.locator("#settings .rsp-region-tab").first().click();
  await page.locator('#settings .rsp-region-tab[aria-pressed="true"]').filter({ hasText: "阅读" }).waitFor();
  await page.locator("#settings .rsp-region-tab").nth(1).click();
  await page.locator("#settings .rsp-region-edit summary").click();
  await page.locator("#settings .rsp-region-edit").getByRole("button", { name: "删除区域" }).click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  check(await page.locator("#settings .rsp-region-tab").count() === 2, "Canceling deletion removed a region");
  await page.locator("#settings .rsp-region-edit").getByRole("button", { name: "删除区域" }).click();
  await page.locator(".host-dialog button.mod-warning").click();
  await page.locator("#settings .rsp-region-tab").nth(1).waitFor({ state: "detached" });
  await scrollToBottom(page);
  await shot(page, "settings-bottom");

  await visit(page, "settings-regions");
  await page.locator("#settings .rsp-region-tab").nth(1).click();
  const prefix = page.locator("#settings .rsp-prefix-value input");
  check(await prefix.inputValue() === "Books", "The books region is missing its preset prefix");
  await prefix.fill("ReadFlowTEST");
  await prefix.press("Enter");
  const firstTag = page.locator('#settings input[data-field="tag"]').first();
  await firstTag.evaluate((input) => input.blur());
  await page.waitForFunction(() => document.querySelector('#settings input[data-field="tag"]').value === "ReadFlowTEST_待读（书籍）");
  await page.locator("#settings").getByRole("switch", { name: "为默认标签加上前缀" }).click();
  await page.waitForFunction(() => document.querySelector('#settings input[data-field="tag"]').value === "待读（书籍）");
  await page.locator("#settings .rsp-region-tab").first().click();
  check(await prefix.inputValue() === "ReadFlow", "The archive prefix changed while editing books");
  await page.locator("#settings .rsp-region-tab").nth(1).click();
  check(await prefix.inputValue() === "ReadFlowTEST", "The books prefix did not persist when switching sheets");
  check(await firstTag.inputValue() === "待读（书籍）", "The books prefix toggle did not persist");
  await shot(page, "settings-regions");

  await visit(page, "settings-dark");
  const darkSettings = await settingsFacts(page);
  check(darkSettings.cardRowAligned && darkSettings.cardRowFlat, "Dark interface card is not merged");
  check(darkSettings.cardRowHeights.every((height) => height === darkSettings.cardRowHeights[0]),
    `Dark interface row heights: ${darkSettings.cardRowHeights}`);
  await shot(page, "settings-dark");
  await scrollToBottom(page);
  await shot(page, "settings-dark-bottom");

  await visit(page, "panel");
  const light = await panelFacts(page);
  check(light.groups.join("|") === "待读|在读|归档", `Light groups: ${light.groups}`);
  check(light.unmarkedText === false, "Workspace still shows Unmarked");
  check(light.setupText === false && light.setupNodes === 0, "Workspace still shows the initialize entry");
  check(light.openGroups.length === 3, `Light default expansion: ${light.openGroups}`);
  check(light.rows > 0, "Light workspace has no rows");
  check(light.regionOptions.join("|") === "存档|读书笔记", `Light regions: ${light.regionOptions}`);
  check(light.activeRegion === "存档", `Light active region: ${light.activeRegion}`);
  check(light.overflow <= 0 && light.rowOverflow === 0, `Light overflow: ${light.overflow}/${light.rowOverflow}`);
  check(/^管理笔记: \d+$/.test(light.statusBar.trim()), `Status bar: ${light.statusBar}`);
  check(light.statusBarDetails.includes("待读") && !light.statusBarDetails.includes("未标记"),
    `Status bar details: ${light.statusBarDetails}`);
  await page.evaluate(() => window.readingStatus.app.workspace.openLinkText("阅读笔记/外部资料/14 需要标记的资料.md"));
  await page.waitForTimeout(80);
  const unboundCard = await page.evaluate(() => {
    const card = document.querySelector(".rsp-current");
    return {
      pill: card.querySelectorAll(".rsp-status-pill").length,
      text: card.textContent,
      switches: card.querySelectorAll(".rsp-current-status-actions button").length,
    };
  });
  check(unboundCard.pill === 0 && !unboundCard.text.includes("未标记"), `Unbound card pill: ${JSON.stringify(unboundCard)}`);
  check(unboundCard.switches === 3, `Unbound card switches: ${unboundCard.switches}`);
  await page.evaluate(() => window.readingStatus.app.workspace.openLinkText(
    "阅读笔记/待整理/01 组织如何使用知识：从研究笔记、跨团队协作到长期归档的完整观察与复盘.md"));
  await page.waitForTimeout(80);
  await shot(page, "workspace-light");
  check(light.regionManagement === 0, "Panel offers region management");
  await page.locator(".rsp-panel .rsp-region-tab").nth(1).click();
  await page.waitForTimeout(80);
  const switched = await panelFacts(page);
  check(switched.activeRegion === "读书笔记", `Switched active region: ${switched.activeRegion}`);
  check(switched.groups.join("|") === "待读（书籍）|在读（书籍）|归档（书籍）", `Switched groups: ${switched.groups}`);
  check(await page.locator(".rsp-current-status-actions button").count() === 0,
    "The active note from the archive region still offers book status actions");
  await shot(page, "workspace-books");

  await visit(page, "readonly");
  const readOnly = await panelFacts(page);
  check(readOnly.readOnly, "Read-only notice is missing");
  check(readOnly.actionButtons === 0, `Read-only actions: ${readOnly.actionButtons}`);
  check(readOnly.regionOptions.length === 2, `Read-only regions: ${readOnly.regionOptions}`);
  await shot(page, "workspace-readonly");

  await visit(page, "dark");
  const dark = await panelFacts(page);
  check(dark.unmarkedText === false, "Dark workspace still shows Unmarked");
  check(dark.setupNodes === 0, "Dark workspace still shows the initialize entry");
  await shot(page, "workspace-dark");

  const touch = await page.context().browser().newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
  });
  const phone = await touch.newPage();
  await prepare(phone);
  await visit(phone, "phone");
  const narrow = await panelFacts(phone);
  check(narrow.groups.join("|") === "待读|在读|归档", `Phone groups: ${narrow.groups}`);
  check(narrow.unmarkedText === false, "Phone workspace still shows Unmarked");
  check(narrow.setupNodes === 0, "Phone workspace still shows the initialize entry");
  check(narrow.overflow <= 0 && narrow.rowOverflow === 0, `Phone overflow: ${narrow.overflow}/${narrow.rowOverflow}`);
  await shot(phone, "workspace-phone");

  await visit(phone, "settings");
  const narrowSettings = await settingsFacts(phone);
  check(narrowSettings.paneOverflow <= 0, `Narrow settings overflow: ${narrowSettings.paneOverflow}`);
  check(narrowSettings.setupText === "初始化", `Narrow initialize button: ${narrowSettings.setupText}`);
  await shot(phone, "settings-narrow");
  await scrollToBottom(phone);
  await shot(phone, "settings-narrow-bottom");

  await touch.close();
  check(errors.length === 0, errors.join(" | "));
  return { light, switched, readOnly, dark, narrow, settings, darkSettings, narrowSettings, errors };
}
