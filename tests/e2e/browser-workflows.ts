import assert from "node:assert/strict";
import { getMessages, supportedLocales, translate } from "../../src/i18n/messages";
import { chromium, type Page } from "playwright-core";

type Account = { identifier: string; userId: string };

export async function runBrowserTests(baseURL: string, picker: Account, checker: Account, leader: Account, pin: string) {
  const browser = await chromium.launch();
  const errors: string[] = [];
  const output = process.argv.find(arg => arg.startsWith("--screenshots="))?.slice(14);
  async function snapshot(page: Page, name: string) {
    if (output) await page.screenshot({ path: output + "/" + name + ".png" });
  }
  async function login(user: Account, mobile = false) {
    const page = await browser.newPage({ baseURL, isMobile: mobile, hasTouch: mobile,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    page.setDefaultTimeout(10_000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (["error", "warning"].includes(message.type()) && !/401|ERR_INTERNET_DISCONNECTED/.test(message.text())) errors.push(message.text());
    });
    // Exercise the scheduled theme in CI even when it runs outside December.
    if (mobile) await page.clock.setFixedTime(new Date("2026-12-11T12:00:00Z"));
    await page.goto("/");
    await page.locator("[name=identifier]").fill(user.identifier);
    await page.locator("[name=pin]").fill(pin);
    await page.locator(".auth-form-wrap button[type=submit]").click();
    await page.locator(".workspace-content").waitFor();
    assert.match(await page.title(), /Short Pick/);
    assert.equal(new URL(page.url()).origin, baseURL);
    return page;
  }
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
  async function checkMobileLanguages(page: Page) {
    const menu = page.locator(".sidebar-open");
    const greeting = page.locator(".christmas-greeting p");
    await greeting.waitFor();
    for (const language of ["nl", "pl", "es", "en"]) {
      const updated = page.waitForResponse(r => r.url().endsWith("/api/profile") && r.request().method() === "PATCH" && r.ok());
      await menu.locator(".language-field select").selectOption(language);
      await updated;
      await page.locator(`html[lang="${language}"]`).waitFor();
      await page.evaluate(() => document.fonts.ready);
      for (const region of [menu, page.locator(".topbar"), greeting, page.locator(".workspace-content")]) {
        assert.ok(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1), language + " overflow in " + region);
      }
    }
  }
  async function checkChristmasMenu(page: Page, name: string) {
    const menu = page.locator(".sidebar-open");
    await menu.waitFor();
    await menu.evaluate(async el => {
      await document.fonts.ready;
      await Promise.all(el.getAnimations().map(animation => animation.finished));
    });
    const scene = await menu.locator(".sidebar-brand").evaluate(el => {
      const art = getComputedStyle(el, "::after");
      const header = el.getBoundingClientRect();
      const firstLink = el.parentElement!.querySelector("nav")!.getBoundingClientRect();
      return {
        image: art.backgroundImage, width: parseFloat(art.width), height: parseFloat(art.height),
        clear: header.top >= 0 && header.bottom <= firstLink.top && header.bottom <= innerHeight,
      };
    });
    assert.match(scene.image, /christmas-storybook\.webp/);
    assert.ok(scene.width >= 60 && scene.height >= 60 && scene.clear, JSON.stringify(scene));
    assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await snapshot(page, name);
  }
  const create = async (page: Page, orderNumber: string, sku = "ORIGINAL") => {
    const res = await page.request.post("/api/cases", { data: { orderNumber, firstLine: { location: "03.AA.1", sku, quantity: 1 } } });
    assert.equal(res.status(), 201);
    return (await res.json()).case as { id: string };
  };
  try {
    const page = await login(picker, true);
    const first = await create(page, "341151");
    const second = await create(page, "341152");
    await button(page, "Refresh").click();
    await button(page, "341151").waitFor();
    const lookup = async (order: string) => {
      await page.locator(".order-lookup-form input").fill(order);
      await button(page, "Find order").click();
      await page.locator("#case-detail-title").filter({ hasText: order }).waitFor();
    };
    await snapshot(page, "home");
    assert.equal((await page.request.get("/api/operations/workers?purpose=checks")).status(), 403);
    await page.locator(".mobile-menu-button").click();
    const menu = page.locator(".sidebar-open");
    await menu.waitFor();
    await page.setViewportSize({ width: 320, height: 640 });
    await checkChristmasMenu(page, "santa-picker");
    await checkMobileLanguages(page);
    const theme = menu.locator(".theme-field select");
    await theme.selectOption("dark");
    assert.equal(await theme.inputValue(), "dark");
    await theme.selectOption("system");
    const seasonal = menu.locator(".christmas-toggle");
    if (await seasonal.isVisible() && await seasonal.getAttribute("aria-pressed") === "true") {
      await seasonal.click();
      await menu.locator('.christmas-toggle[aria-pressed=false]').waitFor();
      assert.equal(await menu.locator(".sidebar-brand").evaluate(el => getComputedStyle(el, "::after").backgroundImage), "none");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await snapshot(page, "menu");
    await page.locator(".nav-scrim").click({ position: { x: 375, y: 350 } });
    await page.locator(".mobile-notifications").click();
    await page.locator(".assignment-sound input").click();
    await page.locator(".assignment-sound input:checked").waitFor();
    await page.locator(".mobile-menu-button").click();
    await menu.getByText("My work", { exact: true }).click();
    await button(page, "341151").waitFor();
    console.log("[browser] mobile menu, four locales, appearance and assignment sound opt-in passed");
    await lookup("341153");
    const location = page.locator("input[name=location]");
    const sku = page.locator("input[name=sku]");
    await page.waitForSelector('input[name=location]:focus');
    await location.fill("04bb2");
    await location.press("Enter");
    assert.ok(await sku.evaluate(element => element === document.activeElement));
    await sku.fill("UNSAVED");
    await button(page, "341151").click();
    await button(page, "Add missing item").click();
    assert.equal(await sku.inputValue(), "");
    await location.fill("08aa3");
    await sku.fill("FOR-341151");
    const qty = page.locator(".quantity-control input");
    await qty.press("End");
    await qty.press("Backspace");
    await qty.press("2");
    assert.equal(await qty.inputValue(), "2");
    await snapshot(page, "order");
    await page.context().setOffline(true);
    await button(page, "Save item to 341151").click();
    const retry = button(page, "Try again");
    await retry.waitFor();
    assert.equal(await sku.inputValue(), "FOR-341151");
    await page.getByText("Offline", { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const alert = document.querySelector(".add-line-panel [role=alert]")?.getBoundingClientRect();
      const retry = document.querySelector(".add-line-panel button[type=submit]")?.getBoundingClientRect();
      const header = document.querySelector(".case-detail-heading")?.getBoundingClientRect();
      return alert && retry && header && alert.top >= header.bottom && retry.bottom <= window.innerHeight;
    });
    await snapshot(page, "offline");
    await page.context().setOffline(false);
    await retry.click();
    await page.locator(".check-detail-lines").getByText("FOR-341151", { exact: true }).waitFor();
    const saved = (await (await page.request.get("/api/cases/" + first.id)).json()).case;
    assert.equal(saved.lines[1].quantity, 2);
    assert.equal(saved.lines[1].sku, "FOR-341151");
    await page.locator("textarea").fill("draft for the first order");
    await button(page, "Order placed in Short Pick / Hold").click();
    await lookup("341152");
    assert.equal(await page.locator("textarea").inputValue(), "");
    assert.equal(await button(page, "Confirm placement").count(), 0);
    await page.goto("/?case=" + second.id);
    await page.locator("#case-detail-title").waitFor();
    await button(page, "341151").click();
    await page.waitForURL("**/?case=" + first.id);
    await page.reload();
    await page.locator("#case-detail-title").filter({ hasText: "341151" }).waitFor();
    console.log("[browser] order, quantity, scan focus, offline retry, draft isolation and links passed");

    for (let i = 0; i < 18; i++) await create(page, String(600100 + i));
    const checks = await login(checker);
    await checks.locator("nav").getByText("Assignments", { exact: true }).click();
    const queue = checks.locator(".check-section").filter({ hasText: "Available checks" });
    await queue.locator(".pagination-next").click();
    await queue.locator(".pagination-prev:enabled").waitFor();
    await queue.getByRole("button", { name: "Claim check" }).click();
    await queue.getByText("20 in total").waitFor();
    assert.equal(await queue.locator(".check-card").count(), 20);
    await snapshot(checks, "queue");
    const mobileLeader = await login(leader, true);
    await mobileLeader.locator(".mobile-menu-button").click();
    const leaderMenu = mobileLeader.locator(".sidebar-open");
    assert.ok(await leaderMenu.locator("nav button").count() > await page.locator(".sidebar nav button").count());
    await checkChristmasMenu(mobileLeader, "santa-leader");
    await mobileLeader.setViewportSize({ width: 844, height: 390 });
    await checkChristmasMenu(mobileLeader, "santa-landscape");
    await mobileLeader.setViewportSize({ width: 320, height: 568 });
    await mobileLeader.emulateMedia({ colorScheme: "dark" });
    await mobileLeader.locator('html[data-theme="dark"]').waitFor();
    await checkChristmasMenu(mobileLeader, "santa-small");
    await checkMobileLanguages(mobileLeader);
    await leaderMenu.locator(".signout-nav").scrollIntoViewIfNeeded();
    assert.ok(await leaderMenu.locator(".signout-nav").evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await mobileLeader.context().close();
    const ops = await login(leader);
    await ops.getByLabel("Filter by action").selectOption("UNCLAIMED");
    const search = ops.locator('input[type="search"]');
    await search.fill("for-341151");
    await ops.getByText("1 in total", { exact: true }).first().waitFor();
    await ops.getByText("341151", { exact: true }).first().waitFor();
    await search.fill("08aa3");
    await ops.waitForResponse(r => r.url().includes("q=08aa3") && r.ok());
    await ops.getByText("341151", { exact: true }).first().waitFor();
    await snapshot(ops, "dashboard");
    await ops.locator("nav").getByText("Assignments", { exact: true }).click();
    const workerOptions = ops.locator(".check-worker-select").first().locator("option");
    await workerOptions.filter({ hasText: "E2E picker" }).waitFor({ state: "attached" });
    assert.equal(await workerOptions.count(), 105);
    const openCheck = (order: string) => ops.locator(".check-card").filter({ hasText: order }).locator(".check-detail-button").click();
    await openCheck("600117");
    await ops.locator(".case-message-form textarea").fill("unsent note");
    await ops.locator(".case-back-button").click();
    await openCheck("600116");
    assert.equal(await ops.locator(".case-message-form textarea").inputValue(), "");
    await ops.locator(".case-back-button").click();
    const available = (await (await ops.request.get("/api/checks?scope=available")).json()).checks;
    const task = available.find((item: { orderNumber: string }) => item.orderNumber === "600117");
    const assign = await ops.request.patch("/api/checks/" + task.id + "/assign", { data: { userId: picker.userId } });
    assert.equal(assign.status(), 200);
    const badge = await (await page.request.get("/api/notifications/badge")).json();
    assert.ok(Number.isFinite(Date.parse(badge.latestAssignment)) && badge.unreadCount > 0 && !badge.notifications);
    const notification = (await (await page.request.get("/api/notifications")).json()).notifications
      .find((item: { caseId: string }) => item.caseId === task.caseId);
    await page.goto("/?section=notifications&notification=" + notification.id);
    await button(page, "Complete check").waitFor();
    await page.waitForURL(/section=assignments/);
    await page.reload();
    await button(page, "Complete check").waitFor();
    console.log("[browser] queue recovery, dashboard, large directory and notification reload passed");

    for (let i = 0; i < 50; i++) {
      const res = await page.request.post("/api/cases/" + second.id + "/lines",
        { data: { location: "05.BB.1", sku: "ITEM-" + i, quantity: 1 } });
      assert.equal(res.status(), 201);
    }
    await page.goto("/?case=" + second.id);
    await page.locator(".pagination-more").click();
    await page.locator('[data-testid="timeline-event"]').nth(51).waitFor();
    assert.equal(await page.locator('[data-testid="timeline-event"]').count(), 52);
    await ops.locator("nav").getByText("Reports", { exact: true }).click();
    const expand = ops.locator('[aria-controls="analytics-filters-body"]');
    if (await expand.getAttribute("aria-expanded") === "false") await expand.click();
    for (const days of [7, 30, 90]) {
      const response = ops.waitForResponse(r => r.url().includes("/api/analytics?") && r.ok()
        && Date.parse(new URL(r.url()).searchParams.get("to")!) - Date.parse(new URL(r.url()).searchParams.get("from")!) === (days - 1) * 86400000);
      await ops.getByLabel("Date preset").selectOption(String(days));
      const { current } = (await (await response).json()).management.comparison;
      assert.equal(Date.parse(current.toExclusive) - Date.parse(current.from), days * 86400000);
    }
    await snapshot(ops, "reports");
    const mobile = await login(picker, true);
    const pickup = await create(mobile, "341154");
    const lineId = (await (await mobile.request.get("/api/cases/" + pickup.id)).json()).case.lines[0].id;
    const linePath = `/api/cases/${pickup.id}/lines/${lineId}`;
    const pickupLocation = "NLVW/Pick/H.B/C Endcap - 4";
    const replenish = await ops.request.post(linePath + "/replenishment", {
      data: { state: "COMPLETED", note: pickupLocation, retrieverUserId: picker.userId },
    });
    assert.equal(replenish.status(), 201);
    await mobile.locator(".mobile-menu-button").click();
    const pickerMenu = mobile.locator(".sidebar-open");
    await pickerMenu.locator(".language-field select").selectOption("nl");
    await pickerMenu.getByText("Toewijzingen", { exact: true }).click();
    const assignment = mobile.locator(".check-card").filter({ hasText: "341154" });
    await assignment.getByText("Ophalen bij " + pickupLocation).waitFor();
    assert.doesNotMatch(await assignment.innerText(), /03\.AA\.1/);
    assert.ok(await assignment.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await assignment.scrollIntoViewIfNeeded();
    await snapshot(mobile, "pickup-assignment");
    await assignment.locator(".check-detail-button").click();
    const line = mobile.locator('[data-line-id="' + lineId + '"]');
    await line.getByText("Ophalen bij " + pickupLocation).waitFor();
    assert.doesNotMatch(await line.innerText(), /03\.AA\.1/);
    await line.evaluate(el => el.scrollIntoView({ block: "center" }));
    await snapshot(mobile, "pickup-nl");
    await line.locator("summary").click();
    await line.locator("details").getByText("03.AA.1", { exact: false }).waitFor();
    await mobile.locator(".mobile-menu-button").click();
    await pickerMenu.locator(".language-field select").selectOption("en");
    await pickerMenu.getByText("My work", { exact: true }).click();
    await mobile.emulateMedia({ colorScheme: "dark" });
    await mobile.locator('html[data-theme="dark"]').waitFor();
    const card = mobile.locator(".check-card").filter({ hasText: "341154" });
    await card.getByRole("button", { name: "Could not retrieve" }).click();
    const confirmation = "Your team leader has been notified. Continue picking.";
    await mobile.locator(".check-notice").filter({ hasText: confirmation }).waitFor();
    await card.waitFor({ state: "detached" });
    await snapshot(mobile, "pickup-reported");
    await mobile.reload();
    await mobile.locator(".empty-pickups").waitFor();
    await button(mobile, "341154").click();
    await line.locator(".retrieval-report").filter({ hasText: confirmation }).waitFor();
    assert.ok(!(await line.innerText()).includes("Collects"));
    assert.equal(await button(mobile, "Could not retrieve").count(), 0);
    assert.equal(await button(mobile, "Confirm retrieved").count(), 0);
    await line.evaluate(el => el.scrollIntoView({ block: "center" }));
    await snapshot(mobile, "pickup-followup");

    // Simulate older duplicate entries without writing fabricated history.
    const historyUrl = "**/api/cases/" + pickup.id + "?*";
    await mobile.route(historyUrl, async route => {
      const response = await route.fetch();
      const json = await response.json();
      const failure = json.case.events.find((event: { eventType: string }) => event.eventType === "RETRIEVAL_FAILED");
      for (let n = 1; n <= 2; n++) {
        json.case.events.push({ ...failure, id: "legacy-" + n, createdAt: new Date(Date.parse(failure.createdAt) + n * 1000).toISOString() });
      }
      await route.fulfill({ response, json });
    });
    await mobile.goto("/?case=" + pickup.id);
    const group = mobile.locator(".timeline-repeats");
    const summary = group.getByText("3 reports of this pickup problem");
    await summary.waitFor();
    assert.equal(await group.locator("time:visible").count(), 0);
    await summary.click();
    assert.equal(await group.locator("time:visible").count(), 2);
    if (output) await group.locator("..").screenshot({ path: output + "/pickup-history.png" });
    await summary.click();
    await mobile.unroute(historyUrl);

    await ops.goto("/?section=notifications");
    const alert = ops.locator("article").filter({ hasText: "Pickup failed. Check this order." }).filter({ hasText: "341154" });
    await alert.waitFor();
    await alert.getByText(pickupLocation, { exact: true }).waitFor();
    await alert.scrollIntoViewIfNeeded();
    if (output) await alert.screenshot({ path: output + "/pickup-alert.png" });
    await alert.getByRole("button", { name: "Open", exact: true }).click();
    await ops.locator(`#case-drawer-detail [data-line-id="${lineId}"]`).getByText("Pickup problem reported").waitFor();

    const discovery = await ops.request.post(linePath + "/discovered-location", { data: { location: "07.BB.2" } });
    assert.equal(discovery.status(), 201);
    await card.getByText("Collect from 07.BB.2").waitFor();
    const desktop = await login(picker);
    await desktop.locator("nav").getByText("Assignments", { exact: true }).click();
    await desktop.locator(".check-card").filter({ hasText: "341154" }).locator(".check-detail-button").click();
    const assigned = desktop.locator('[data-line-id="' + lineId + '"]');
    await assigned.getByText("Collect from 07.BB.2").waitFor();
    assert.doesNotMatch(await assigned.innerText(), /03\.AA\.1|Endcap/);
    await assigned.getByRole("button", { name: "Could not retrieve" }).click();
    await assigned.locator(".retrieval-report").filter({ hasText: confirmation }).waitFor();
    assert.equal(await assigned.getByRole("button", { name: "Could not retrieve" }).count(), 0);
    await desktop.locator(".case-back-button").click();
    await desktop.locator(".empty-pickups").waitFor();
    await card.waitFor({ state: "detached" });
    await line.getByText("Collected it later?").click();
    await button(mobile, "Confirm retrieved").click();
    await line.getByText("Retrieved", { exact: true }).waitFor();
    console.log("[browser] single pickup location, failed pickup removal, reload and later confirmation passed");
    const stockCase = await create(mobile, "341155", "A-17");
    const more = await mobile.request.post(`/api/cases/${stockCase.id}/lines`, {
      data: { location: "27.JB.5", sku: "B-42", quantity: 3 },
    });
    assert.equal(more.status(), 201);
    const stockUrl = "/?case=" + stockCase.id;
    await ops.goto(stockUrl);
    const firstLine = ops.locator("#case-drawer-detail [data-line-id]").filter({ hasText: "A-17" });
    const secondLine = ops.locator("#case-drawer-detail [data-line-id]").filter({ hasText: "B-42" });
    await firstLine.waitFor();
    await snapshot(ops, "stock-actions");
    await firstLine.getByRole("button", { name: "Waiting for replenishment" }).click();
    await firstLine.getByText("Add a note (optional)").click();
    await firstLine.locator("textarea").fill("Truck due soon");
    await button(ops, "Mark as waiting").click();
    await firstLine.getByText("On hold").waitFor();
    await mobile.goto(stockUrl);
    const pickerLine = mobile.locator("[data-line-id]").filter({ hasText: "A-17" });
    await pickerLine.getByText(/Waiting for replenishment.*Truck due soon/).waitFor();
    assert.equal(await pickerLine.getByRole("button").count(), 0);
    await snapshot(mobile, "stock-waiting");
    await ops.goto("/");
    await ops.getByLabel("Filter by action").selectOption("WAITING");
    const heldOrder = ops.getByRole("button").filter({ hasText: "341155" }).filter({ hasText: "Waiting for replenishment" });
    await heldOrder.click();
    await firstLine.getByRole("button", { name: "Replenished" }).click();
    assert.ok(await firstLine.getByRole("radio", { name: /Original location.*03.AA.1/ }).isChecked());
    await button(ops, "Send pickup").click();
    await pickerLine.getByText("Collect from 03.AA.1").waitFor();
    assert.doesNotMatch(await pickerLine.innerText(), /Truck due soon/);
    await secondLine.getByRole("button", { name: "Replenished" }).click();
    await secondLine.getByRole("radio", { name: "Different location" }).check();
    const locationInput = secondLine.locator('input:not([type=radio])').first();
    assert.ok(await button(ops, "Send pickup").isDisabled());
    await locationInput.fill("27jb5");
    await secondLine.getByText("Select the original location above.").waitFor();
    await locationInput.fill("44hb5");
    await locationInput.blur();
    await secondLine.evaluate(el => el.scrollIntoView({ block: "center" }));
    await snapshot(ops, "replenished-desktop");
    await ops.setViewportSize({ width: 390, height: 844 });
    await secondLine.evaluate(el => el.scrollIntoView({ block: "center" }));
    assert.ok(await secondLine.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await snapshot(ops, "replenished-mobile");
    await button(ops, "Send pickup").click();
    const otherLine = mobile.locator("[data-line-id]").filter({ hasText: "B-42" });
    await otherLine.getByText("Collect from 44.HB.5").waitFor();
    await firstLine.getByRole("button", { name: "No stock" }).click();
    const dialog = ops.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await firstLine.getByRole("button", { name: "No stock" }).click();
    await dialog.getByText(/No stock left for A-17/).waitFor();
    await snapshot(ops, "no-stock-confirm");
    await dialog.getByRole("button", { name: "Resolve line" }).click();
    await firstLine.getByText("Resolved · No stock").waitFor();
    await mobile.reload();
    await pickerLine.getByText("Resolved · No stock").waitFor();
    assert.equal(await pickerLine.getByRole("button").count(), 0);
    await otherLine.getByText("Collect from 44.HB.5").waitFor();
    await pickerLine.evaluate(el => el.scrollIntoView({ block: "center" }));
    await snapshot(mobile, "no-stock-picker");
    await mobile.goto("/?section=notifications");
    const noStockAlert = mobile.locator("article").filter({ hasText: "No stock left. No pickup needed." });
    assert.match(await noStockAlert.innerText(), /341155[\s\S]*A-17/);
    await noStockAlert.getByRole("button", { name: "Open", exact: true }).click();
    await pickerLine.getByText("Resolved · No stock").waitFor();
    const supervisor = await login(leader, true);
    await supervisor.setViewportSize({ width: 320, height: 640 });
    for (const [index, locale] of supportedLocales.entries()) {
      const { messages } = getMessages(locale);
      if (locale !== "en") {
        for (const key of ["replenishmentWaitingOption", "markWaiting", "replenishmentCompletedOption", "pickupOriginal",
          "pickupDifferent", "sendPickup", "noStockAction", "noStockConfirm", "badgeNoStock", "notificationNoStock",
          "notificationReplenishmentWaiting"] as const) {
          assert.notEqual(messages[key], getMessages("en").messages[key], locale + " missing " + key);
        }
      }
      for (const user of [supervisor, mobile]) {
        const updated = await user.request.patch("/api/profile", { data: { preferredLanguage: locale } });
        assert.ok(updated.ok());
      }
      const order = String(341156 + index);
      const item = await create(mobile, order, "C-23");
      const url = "/?case=" + item.id;
      await supervisor.goto(url);
      await supervisor.locator(`html[lang="${locale}"]`).waitFor();
      const product = supervisor.locator("#case-drawer-detail [data-line-id]").filter({ hasText: "C-23" });
      const action = (name: string) => product.getByRole("button", { name, exact: true });
      const fits = async () => assert.ok(await product.evaluate(el => el.scrollWidth <= el.clientWidth + 1), locale + " overflow");
      await action(messages.replenishmentWaitingOption).waitFor();
      await fits();
      await snapshot(supervisor, "stock-actions-" + locale);
      await action(messages.replenishmentWaitingOption).click();
      await action(messages.markWaiting).click();
      await product.getByText(messages.badgeOnHold, { exact: true }).waitFor();
      await mobile.goto(url);
      const picking = mobile.locator("[data-line-id]").filter({ hasText: "C-23" });
      await picking.getByText(messages.replenishmentStateWAITING).first().waitFor();
      assert.equal(await picking.getByRole("button").count(), 0);
      await action(messages.replenishmentCompletedOption).click();
      assert.equal(await supervisor.getByText(messages.replenishmentWaitingSaved).count(), 0);
      const original = translate(messages, "pickupOriginal", { location: "03.AA.1" });
      assert.ok(await product.getByRole("radio", { name: original }).isChecked());
      await product.getByRole("radio", { name: messages.pickupDifferent }).check();
      const scan = product.locator("input:not([type=radio])").first();
      await scan.fill("11cc1");
      await scan.blur();
      await fits();
      await product.evaluate(el => el.scrollIntoView({ block: "center" }));
      await snapshot(supervisor, "stock-ready-" + locale);
      await action(messages.sendPickup).click();
      await product.getByText("11.CC.1").waitFor();
      await mobile.reload();
      await picking.getByText(translate(messages, "collectFrom", { location: "11.CC.1" })).waitFor();
      await action(messages.noStockAction).click();
      const confirm = supervisor.getByRole("alertdialog");
      await confirm.getByText(translate(messages, "noStockPrompt", { sku: "C-23", location: "11.CC.1" })).waitFor();
      await snapshot(supervisor, "no-stock-confirm-" + locale);
      await confirm.getByRole("button", { name: messages.noStockConfirm }).click();
      await product.getByText(messages.badgeNoStock).waitFor();
      await mobile.reload();
      await picking.getByText(messages.badgeNoStock).waitFor();
      assert.equal(await picking.getByRole("button").count(), 0);
      await mobile.goto("/?section=notifications");
      const alerts = mobile.locator("article").filter({ hasText: order }).filter({ hasText: "C-23" });
      await alerts.filter({ hasText: messages.notificationNoStock }).first().waitFor();
      await alerts.filter({ hasText: messages.notificationReplenishmentWaiting }).first().waitFor();
      console.log("[browser] " + locale + " stock actions, pickup location, resolution and picker alerts passed");
    }
    assert.deepEqual(errors, []);
    console.log("[browser] timeline, reports and console checks passed");
  } finally { await browser.close(); }
}
