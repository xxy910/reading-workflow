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
    target.screenshot({ path: `output/playwright/beta12-${name}.png`, animations: "disabled" });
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
      sections: [...pane.querySelectorAll(":scope > .rsp-setting-section > h2")].map((node) => node.textContent),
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
    };
  });

  await prepare(page);
  await page.setViewportSize({ width: 1180, height: 940 });
  await visit(page, "settings");
  const settings = await settingsFacts(page);
  check(settings.sections.join("|") === "扫描范围|状态配置|界面与显示", `Section order: ${settings.sections}`);
  check(settings.setupText === "初始化", `Initialize button: ${settings.setupText}`);
  check(settings.setupAfterDisplay, "Initialize row is not below Interface & display");
  check(settings.cardRows === 4, `Interface card rows: ${settings.cardRows}`);
  check(settings.cardRowAligned, "Interface rows are not aligned");
  check(settings.cardRowHeights.every((height) => height === settings.cardRowHeights[0]),
    `Interface row heights: ${settings.cardRowHeights}`);
  check(settings.cardRowFlat, "Interface rows still render as separate cards");
  check(settings.paneOverflow <= 0, `Settings overflow: ${settings.paneOverflow}`);
  await shot(page, "settings");
  await scrollToBottom(page);
  await shot(page, "settings-bottom");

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
  return { light, dark, narrow, settings, darkSettings, narrowSettings, errors };
}
