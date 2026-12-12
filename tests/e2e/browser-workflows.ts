import assert from "node:assert/strict";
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
  const create = async (page: Page, orderNumber: string) => {
    const res = await page.request.post("/api/cases", { data: { orderNumber, firstLine: { location: "03.AA.1", sku: "ORIGINAL", quantity: 1 } } });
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
    assert.deepEqual(errors, []);
    console.log("[browser] timeline, reports and console checks passed");
  } finally { await browser.close(); }
}
