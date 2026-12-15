import { continueWithStaleBulkItems } from "./human-mutation-routes";
import { openPrimaryNavigation } from "./navigation";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Request
} from "@playwright/test";

function rethrowPageError(error: Error) {
  throw error;
}

test.beforeEach(({ page }) => {
  page.on("pageerror", rethrowPageError);
});

test("end-of-queue links switch status, clear search, and reset pagination", async ({
  page
}) => {
  await page.goto(
    "/human?fixture_dataset=pagination&search=fixture-page&page=2"
  );
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(
    reviewRowByTitle(page, "Beyond one hundred review")
  ).toBeVisible();
  await page.getByRole("link", { name: "Review answered decisions" }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("status") === "answered" &&
      !["search", "q", "page"].some((key) => url.searchParams.has(key))
  );
  await expect(
    reviewRowByTitle(page, "GitHub security digest for archived repositories")
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/search=fixture-page&page=2/);
  await expect(
    reviewRowByTitle(page, "Beyond one hundred review")
  ).toBeVisible();

  await page.goto("/human?status=answered&search=GitHub");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await page.getByRole("link", { name: "Return to review queue" }).click();
  await expect(page).toHaveURL(
    (url) =>
      !["status", "search", "q", "page"].some((key) =>
        url.searchParams.has(key)
      )
  );
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief")
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/status=answered&search=GitHub/);
});

test("removing a priority chip preserves other priority and type filters", async ({
  page
}) => {
  await page.goto("/human?priority=urgent&priority=high&type=Decision+Check");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  await page
    .getByRole("button", { name: "Remove Priority: Urgent filter" })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.getAll("priority").join() === "high" &&
      url.searchParams.get("type") === "Decision Check"
  );
  const chips = page.getByLabel("Applied filters");
  await expect(chips).not.toContainText("Priority: Urgent");
  await expect(chips).toContainText("Priority: High");
  await expect(chips).toContainText("Type: Decision Check");
  await expect(reviewRowByTitle(page, "Choose follow-up window")).toBeVisible();
});

const redirectNoticeParams = {
  notice: "bulk_answered",
  error: "invalid_request",
  failedActionKind: "file_upload",
  action: "Approve",
  answered: "1",
  failed: "0",
  undo_target: "00000000-0000-4000-8000-000000000511",
  undo_actor: "00000000-0000-4000-8000-000000000504",
  undo_result: "00000000-0000-4000-8000-000000000599",
  resolved: "00000000-0000-4000-8000-000000000511",
  subject: "Permit brief"
};

test("redirect notices strip every notice parameter on load and preserve the view", async ({
  page
}) => {
  const params = new URLSearchParams({
    ...redirectNoticeParams,
    search: "follow-up",
    priority: "high",
    type: "Decision Check",
    order: "title:desc"
  });
  await page.goto(`/human?${params}`);
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(lastActionError(page)).toContainText("invalid request");
  await expect(page).toHaveURL(
    (url) =>
      Object.keys(redirectNoticeParams).every(
        (key) => !url.searchParams.has(key)
      ) &&
      url.searchParams.get("search") === "follow-up" &&
      url.searchParams.get("priority") === "high" &&
      url.searchParams.get("type") === "Decision Check" &&
      url.searchParams.get("order") === "title:desc"
  );
  await expect(reviewRowByTitle(page, "Choose follow-up window")).toBeVisible();
});

test("view changes strip every redirect notice parameter", async ({ page }) => {
  await page.goto("/human?search=follow-up&priority=high");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  // Keep the parameters present until navigation, independently of the notice effect.
  await page.evaluate((noticeParams) => {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(noticeParams))
      url.searchParams.set(key, value);
    window.history.replaceState(window.history.state, "", url);
  }, redirectNoticeParams);
  expect(new URL(page.url()).searchParams.get("subject")).toBe("Permit brief");
  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      Object.keys(redirectNoticeParams).every(
        (key) => !url.searchParams.has(key)
      ) &&
      url.searchParams.get("status") === "answered" &&
      url.searchParams.get("search") === "follow-up" &&
      url.searchParams.get("priority") === "high"
  );
});

test("detail steppers name adjacent reviews and disable links at each end", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const titles = await page
    .locator("article.review-row .row-title")
    .allTextContents();
  expect(titles.length).toBeGreaterThan(2);
  const [first, second] = titles;
  const last = titles.at(-1)!;
  await reviewLinkByTitle(page, first).click();
  const nav = page.getByRole("navigation", { name: "Review navigation" });
  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(nav.locator("span.disabled")).toHaveText("Previous");
  await expect(nav.getByRole("link", { name: /^Previous:/ })).toHaveCount(0);
  await nav.getByRole("link", { name: `Next: ${second}`, exact: true }).click();
  await expect(detail.locator(".detail-title")).toHaveText(second);
  await nav
    .getByRole("link", { name: `Previous: ${first}`, exact: true })
    .click();
  await expect(detail.locator(".detail-title")).toHaveText(first);
  await page.getByRole("button", { name: "Close detail", exact: true }).click();
  await reviewLinkByTitle(page, last).click();
  await expect(detail.locator(".detail-title")).toHaveText(last);
  await expect(nav.locator("span.disabled")).toHaveText("Next");
  await expect(nav.getByRole("link", { name: /^Next:/ })).toHaveCount(0);
});

test("a full backdrop click closes details and Escape closes an unavailable review", async ({
  page
}) => {
  await page.goto("/human?item=00000000-0000-4000-8000-000000000511");
  const dialog = page.getByRole("dialog", {
    name: "Review detail",
    exact: true
  });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/item=/);
  await page.goto("/human?item=00000000-0000-4000-8000-999999999999");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Review unavailable" })
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/item=/);
});

test("snooze buttons retain toggle labels and disabled explanations", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  await row.getByRole("button", { name: "Snooze review", exact: true }).click();
  const restore = row.getByRole("button", {
    name: "Return review to queue",
    exact: true
  });
  await expect(restore).toHaveAttribute("title", "Return review to queue");
  await restore.click();
  await expect(
    row.getByRole("button", { name: "Snooze review", exact: true })
  ).toHaveAttribute("title", "Snooze review");
  const disabled = reviewRowByTitle(page, "Choose follow-up window").getByRole(
    "button",
    { name: "Snooze unavailable for this review", exact: true }
  );
  await expect(disabled).toBeDisabled();
  await expect(disabled).toHaveAttribute(
    "title",
    "Snoozing is disabled for this review"
  );
});

test("response submit buttons keep their label as the title", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief").getByRole(
      "button",
      { name: "Approve permit brief", exact: true }
    )
  ).toHaveAttribute("title", "Approve permit brief");
  await reviewLinkByTitle(page, "Review neighborhood permit brief").click();
  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(
    detail.getByRole("button", { name: "Approve permit brief", exact: true })
  ).toHaveAttribute("title", "Approve permit brief");
  await openSecondaryActions(page);
  await detail
    .getByRole("button", { name: "Request edit", exact: true })
    .click();
  await expect(detail.locator('button[type="submit"]')).toHaveAttribute(
    "title",
    "Request edit"
  );
});

test("detail timestamps are compact, readable, and retain exact UTC values, including compose mode", async ({
  page
}) => {
  await page.goto("/human?search=Review+neighborhood+permit+brief");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  const time = row.locator("time.row-time");
  await expect(time).toHaveAttribute("datetime", "2026-07-01T12:34:56.123Z");
  await expect(time).toHaveAttribute("title", "2026-07-01 12:34:56.123 UTC");
  await expect(row.locator(".row-heading-context .typed-html")).toHaveText(
    "Rev 3"
  );
  expect(
    await row
      .locator(".row-heading-context")
      .evaluate((element) => element.firstElementChild?.tagName)
  ).toBe("TIME");
  await reviewLinkByTitle(page, "Review neighborhood permit brief").click();
  const detail = page.getByRole("region", { name: "Review detail" });
  const timestamps = detail.locator(".detail-timestamps");
  const times = timestamps.locator("time");
  await expect(timestamps.locator("dt")).toHaveText([
    "Card time",
    "Added to Outbox",
    "Updated in Outbox"
  ]);
  await expect(times).toHaveText(["6 wk. ago", "6 wk. ago", "6 wk. ago"]);
  const expectedTimes = [
    ["Card time", "2026-07-01T12:34:56.123Z", "2026-07-01 12:34:56.123 UTC"],
    [
      "Added to Outbox",
      "2026-07-01T13:00:00.000Z",
      "2026-07-01 13:00:00.000 UTC"
    ],
    [
      "Updated in Outbox",
      "2026-07-01T13:20:00.000Z",
      "2026-07-01 13:20:00.000 UTC"
    ]
  ];
  for (const [index, [label, iso, exact]] of expectedTimes.entries()) {
    const time = times.nth(index);
    await expect(time).toHaveAttribute("datetime", iso);
    await expect(time).toHaveAttribute("tabindex", "0");
    const tooltipId = await time.getAttribute("aria-describedby");
    expect(tooltipId).toBeTruthy();
    const tooltip = timestamps.locator(`[id="${tooltipId}"]`);
    await expect(tooltip).toHaveAttribute("role", "tooltip");
    await expect(tooltip).toHaveText(`${label}: ${exact}`);
    await expect(tooltip).toBeHidden();
    await expect(timestamps.locator("dd").nth(index)).toMatchAriaSnapshot(`
      - definition:
        - time: 6 wk. ago
        - text: "; ${exact}"
    `);
    await expect(time.locator("svg")).toBeVisible();
    await time.focus();
    await expect(time).toBeFocused();
    await expect(tooltip).toBeVisible();
    await time.blur();
    await expect(tooltip).toBeHidden();
    await time.hover();
    await expect(tooltip).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
  }
  await expect
    .poll(() =>
      times.evaluateAll(
        (elements) =>
          new Set(
            elements.map((element) =>
              Math.round(element.getBoundingClientRect().top)
            )
          ).size
      )
    )
    .toBe(1);
  await timestamps.evaluate((element) => {
    element.style.fontSize = "2rem";
  });
  await expect
    .poll(() =>
      timestamps.evaluate(
        (element) => element.scrollWidth <= element.clientWidth
      )
    )
    .toBe(true);
  await page.getByRole("button", { name: "Close detail", exact: true }).click();
  await page.goto(
    "/human?item=00000000-0000-4000-8000-000000000512&compose=pick_date"
  );
  await expect(detail.getByLabel("Follow-up date")).toBeVisible();
  await expect(timestamps.locator("dt")).toHaveText([
    "Card time",
    "Added to Outbox",
    "Updated in Outbox"
  ]);
  await expect(times).toHaveText(["6 wk. ago", "6 wk. ago", "6 wk. ago"]);
  await page.goto("/human?status=answered&search=electrician");
  const absent = reviewRowByTitle(
    page,
    "Confirm the electrician’s arrival window"
  );
  await expect(absent.locator("time.row-time")).toHaveCount(0);
  await reviewLinkByTitle(
    page,
    "Confirm the electrician’s arrival window"
  ).click();
  await expect(detail.locator(".detail-timestamps dt")).toHaveText([
    "Added to Outbox",
    "Updated in Outbox"
  ]);
});

test("card time stays readable next to long corner content", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "Desktop covers the non-wrapping metadata row");
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/human?search=Review+neighborhood+permit+brief");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  await row.locator(".row-heading-context .typed-html").evaluate((corner) => {
    corner.textContent =
      "A long caller-supplied corner describing the email thread and its source context. ".repeat(
        3
      );
  });
  const time = row.locator("time.row-time");
  await expect(time).toBeVisible();
  await expect
    .poll(() =>
      row
        .locator(".row-heading-context .typed-html")
        .evaluate((element) => element.scrollWidth > element.clientWidth)
    )
    .toBe(true);
  await expect
    .poll(() =>
      time.evaluate((element) => element.scrollWidth <= element.clientWidth)
    )
    .toBe(true);
});

test("card time sorting uses newest first by default and keeps missing values last either way", async ({
  page
}) => {
  await page.goto("/human");
  await openReviewTools(page);
  await page.getByLabel("Sort: Priority").click();
  await expect(page.getByLabel("Sort 1 field")).toHaveCSS("font-size", "18px");
  await expect(page.getByLabel("Sort 1 direction")).toHaveCSS(
    "font-size",
    "18px"
  );
  await page.getByLabel("Sort 1 field").selectOption({ label: "Card time" });
  await expect(page.getByLabel("Sort 1 direction")).toHaveValue("desc");
  await expect(page).toHaveURL(/order=card_time%3Adesc/);
  const rows = page.locator("article.review-row");
  await expect(rows.nth(0).locator(".row-title")).toHaveText(
    "Review neighborhood permit brief"
  );
  await expect(rows.nth(1).locator(".row-title")).toHaveText(
    "Choose follow-up window"
  );
  await expect(rows.nth(2).locator("time.row-time")).toHaveCount(0);
  await page.getByLabel("Sort 1 direction").selectOption("asc");
  await expect(page).toHaveURL(/order=card_time%3Aasc/);
  await expect(rows.nth(0).locator(".row-title")).toHaveText(
    "Choose follow-up window"
  );
  await expect(rows.nth(1).locator(".row-title")).toHaveText(
    "Review neighborhood permit brief"
  );
  await expect(rows.nth(2).locator("time.row-time")).toHaveCount(0);
});

test("feedback stays local across reloads and failures, then accompanies one answer", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const row = reviewRowByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  );
  const requests: Request[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/human/mutations")) requests.push(request);
  });
  const button = row.getByRole("button", { name: "Add feedback" });
  await expect(button).toHaveText("");
  await button.click();
  const popup = page.getByRole("dialog", { name: "Feedback", exact: true });
  const feedback = popup.getByRole("textbox", { name: "Feedback" });
  await expect(feedback).toBeFocused();
  await expect(feedback).toHaveCSS("font-size", "18px");
  await feedback.fill("Please rename this before proceeding.");
  await popup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(
    row.getByRole("button", { name: "Edit feedback" })
  ).toBeFocused();
  await expect(row.locator(".feedback-dot")).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.reload();
  await expect(
    row.getByRole("button", { name: "Edit feedback" })
  ).toBeVisible();
  await row.getByRole("button", { name: "Edit feedback" }).click();
  await expect(popup.getByRole("textbox", { name: "Feedback" })).toHaveValue(
    "Please rename this before proceeding."
  );
  await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.route("**/human/mutations", (route) =>
    route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        operation: "answer",
        inputItemIds: [],
        code: "temporary_unavailable",
        message: "Please retry."
      })
    })
  );
  await row.getByRole("button", { name: "Approve to send" }).click();
  await expect(lastActionError(page)).toContainText("Please retry.");
  await expect(
    row.getByRole("button", { name: "Edit feedback" })
  ).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].postData()).toContain('name="feedback"');
  expect(requests[0].postData()).toContain(
    "Please rename this before proceeding."
  );
  await page.unroute("**/human/mutations");
  await row.getByRole("button", { name: "Approve to send" }).click();
  await expect(lastUndoButton(page)).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1].postData()).toContain(
    "Please rename this before proceeding."
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("agent-outbox:feedback:")
          ).length
      )
    )
    .toBe(0);
});

test("feedback in a detail popup can be cleared without submitting or closing details", async ({
  page
}) => {
  await page.goto("/human");
  await reviewLinkByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  ).click();
  const detail = page.getByRole("dialog", {
    name: "Review detail",
    exact: true
  });
  await detail.getByRole("button", { name: "Add feedback" }).click();
  const popup = page.getByRole("dialog", { name: "Feedback", exact: true });
  await popup.getByRole("textbox", { name: "Feedback" }).fill("A draft");
  await popup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(popup).toBeHidden();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Edit feedback" }).click();
  await popup.getByRole("textbox", { name: "Feedback" }).fill("");
  await popup.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    detail.getByRole("button", { name: "Add feedback" })
  ).toBeVisible();
  await expect(detail.locator(".feedback-dot")).toHaveCount(0);
});

test("feedback Cancel, Escape, and outside clicks discard edits without closing details", async ({
  page
}) => {
  await page.goto("/human");
  await reviewLinkByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  ).click();
  const detail = page.getByRole("dialog", {
    name: "Review detail",
    exact: true
  });
  const popup = page.getByRole("dialog", { name: "Feedback", exact: true });
  const mutations: Request[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/human/mutations")) mutations.push(request);
  });
  for (const saved of ["", "Saved feedback"]) {
    if (saved) {
      await detail.getByRole("button", { name: "Add feedback" }).click();
      await popup.getByRole("textbox", { name: "Feedback" }).fill(saved);
      await popup.getByRole("button", { name: "Save", exact: true }).click();
    }
    const icon = detail.getByRole("button", {
      name: saved ? "Edit feedback" : "Add feedback"
    });
    for (const dismissal of ["cancel", "escape", "outside"]) {
      await icon.click();
      await expect(
        popup.getByRole("textbox", { name: "Feedback" })
      ).toHaveValue(saved);
      await expect(popup.getByRole("button")).toHaveCount(2);
      await popup
        .getByRole("textbox", { name: "Feedback" })
        .fill("Unsaved edits");
      await popup.getByRole("heading", { name: "Feedback" }).click();
      await expect(popup).toBeVisible();
      if (dismissal === "cancel")
        await popup
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
      else if (dismissal === "escape") await page.keyboard.press("Escape");
      else await page.mouse.click(5, 5);
      await expect(popup).toBeHidden();
      await expect(detail).toBeVisible();
      await expect(icon).toBeFocused();
      await expect(detail.locator(".feedback-dot")).toHaveCount(saved ? 1 : 0);
    }
    await icon.click();
    await expect(popup.getByRole("textbox", { name: "Feedback" })).toHaveValue(
      saved
    );
    await popup.getByRole("button", { name: "Cancel", exact: true }).click();
  }
  expect(mutations).toHaveLength(0);
});

test("bulk answers include each feedback draft and clear only successful entries", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const permit = reviewRowByTitle(page, "Review neighborhood permit brief");
  const followUp = reviewRowByTitle(page, "Choose follow-up window");
  for (const [row, text] of [
    [permit, "Permit feedback"],
    [followUp, "Follow-up feedback"]
  ] as const) {
    await row.getByRole("button", { name: "Add feedback" }).click();
    const popup = page.getByRole("dialog", { name: "Feedback", exact: true });
    await popup.getByRole("textbox", { name: "Feedback" }).fill(text);
    await popup.getByRole("button", { name: "Save", exact: true }).click();
  }
  await page.route("**/human/mutations", async (route) => {
    const body = route.request().postData();
    expect(body).toContain(
      'name="feedback.00000000-0000-4000-8000-000000000511"'
    );
    expect(body).toContain("Permit feedback");
    expect(body).toContain(
      'name="feedback.00000000-0000-4000-8000-000000000512"'
    );
    expect(body).toContain("Follow-up feedback");
    // The endpoint answers the first item and rejects the second as stale.
    await continueWithStaleBulkItems(route, (index) => index === 1);
  });
  await openReviewTools(page);
  await page
    .getByRole("button", { name: /^(Select items|Bulk select)$/ })
    .click();
  await permit.getByRole("checkbox", { name: "Select review" }).check();
  await followUp.getByRole("checkbox", { name: "Select review" }).check();
  await page
    .getByRole("button", { name: "Apply Approve permit brief" })
    .click();
  await expect(lastActionError(page)).toContainText("1 answered, 1 failed");
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith("agent-outbox:feedback:"))
          .map((key) => localStorage.getItem(key))
      )
    )
    .toEqual(["Follow-up feedback"]);
});

test("first-time self-serve signup fixture lands on a provisioned human account", async ({
  page
}) => {
  await page.goto("/human");
  await expect(
    page.getByRole("heading", { name: "Needs review" })
  ).toBeVisible();
  const existingAccountId = await page
    .getByTestId("fixture-account-id")
    .textContent();
  const existingOwnerMembership = await page
    .getByTestId("owner-membership")
    .locator("strong")
    .textContent();
  await expect(page.getByTestId("provisioned-account")).toHaveText("no");

  await page.goto("/sign-up");

  await expect(
    page.getByRole("heading", { name: "Browser fixture signup" })
  ).toBeVisible();
  const signupLink = page.getByRole("link", { name: "Create test account" });
  const signupHref = await signupLink.getAttribute("href");
  expect(signupHref).not.toBeNull();
  const providerSubject = new URL(
    signupHref ?? "",
    "http://browser-fixture.test"
  ).searchParams.get("fixture_provider_subject");
  expect(providerSubject).toBeTruthy();
  await signupLink.click();

  await expect(page).toHaveURL(/\/human/);
  await expect(
    page.getByRole("heading", { name: "Needs review" })
  ).toBeVisible();
  await expect(page.getByTestId("provisioned-account")).toHaveText("yes");
  await expect(page.getByTestId("fixture-account-id")).not.toHaveText(
    existingAccountId ?? ""
  );
  await expect(
    page.getByTestId("owner-membership").locator("strong")
  ).not.toHaveText(existingOwnerMembership?.trim() ?? "");
  await expect(page.getByLabel("Account status")).toContainText(
    providerSubject ?? ""
  );
});

test("upgrade billing actions submit checkout intervals and preserve portal", async ({
  page
}) => {
  let checkoutHold = deferred();
  let portalHold = deferred();
  const checkoutRequests: unknown[] = [];
  const portalBodies: Array<string | null> = [];

  await page.route("**/api/billing/checkout", async (route) => {
    expect(route.request().headers()["content-type"]).toContain(
      "application/json"
    );
    checkoutRequests.push(postJson(route.request()));
    await checkoutHold.promise;
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        error: { message: "Fixture checkout stopped." }
      })
    });
  });
  await page.route("**/api/billing/portal", async (route) => {
    portalBodies.push(route.request().postData());
    await portalHold.promise;
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        error: { message: "Fixture portal stopped." }
      })
    });
  });

  await page.goto("/upgrade");

  await expect(
    page.getByRole("heading", { name: "Upgrade Agent Outbox" })
  ).toBeVisible();
  const monthlyButton = page.getByRole("button", {
    name: "Start $5/mo checkout"
  });
  const yearlyButton = page.getByRole("button", {
    name: "Start $50/year checkout"
  });
  const portalButton = page.getByRole("button", {
    name: "Open billing portal"
  });
  await expect(monthlyButton).toBeVisible();
  await expect(yearlyButton).toBeVisible();
  await expect(portalButton).toBeVisible();

  await monthlyButton.click();
  await expect.poll(() => checkoutRequests.length).toBe(1);
  expect(checkoutRequests[0]).toEqual({ interval: "monthly" });
  await expect(
    page.getByRole("button", { name: "Starting $5/mo..." })
  ).toBeDisabled();
  await expect(yearlyButton).toBeDisabled();
  await expect(portalButton).toBeDisabled();
  checkoutHold.resolve();
  await expect(page.locator(".form-error")).toContainText(
    "Fixture checkout stopped."
  );

  checkoutHold = deferred();
  await yearlyButton.click();
  await expect.poll(() => checkoutRequests.length).toBe(2);
  expect(checkoutRequests[1]).toEqual({ interval: "yearly" });
  await expect(monthlyButton).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Starting $50/year..." })
  ).toBeDisabled();
  await expect(portalButton).toBeDisabled();
  checkoutHold.resolve();
  await expect(page.locator(".form-error")).toContainText(
    "Fixture checkout stopped."
  );

  portalHold = deferred();
  await portalButton.click();
  await expect.poll(() => portalBodies.length).toBe(1);
  expect(portalBodies[0]).toBeNull();
  await expect(monthlyButton).toBeDisabled();
  await expect(yearlyButton).toBeDisabled();
  await expect(page.getByRole("button", { name: "Opening..." })).toBeDisabled();
  portalHold.resolve();
  await expect(page.locator(".form-error")).toContainText(
    "Fixture portal stopped."
  );
});

test("account popup identifies the user, shows free usage, and links to upgrade", async ({
  page,
  isMobile
}) => {
  await page.goto("/human?fixture_plan=free");
  await page.getByLabel("Account status").locator("summary").click();

  const popup = page.locator(".account-popover");
  await expect(popup).toBeVisible();
  await expect(popup).toContainText("Alex Morgan");
  await expect(popup).toContainText("alex@example.com");
  await expect(popup).toContainText("GitHub");
  await expect(popup).toContainText("Free");
  await expect(popup).toContainText("184 of 5,000");
  await expect(popup).toContainText("4,628 of 100,000");
  await expect(popup).toContainText("1.3 MB of 32 MB");
  await expect(popup.getByRole("link", { name: "Upgrade" })).toHaveAttribute(
    "href",
    "/upgrade"
  );
  await expect(popup.getByRole("link", { name: "Sign out" })).toHaveAttribute(
    "href",
    "/sign-out"
  );
  await expect(popup.locator(".account-usage-track")).toHaveCount(0);
  const closeButton = popup.getByRole("button", { name: "Close account menu" });
  const backdrop = page.getByRole("button", { name: "Dismiss account menu" });
  if (isMobile) {
    await expect(closeButton).toBeVisible();
    await expect(backdrop).toBeVisible();
    const urlBefore = page.url();
    const viewport = page.viewportSize();
    await backdrop.click({
      position: {
        x: 8,
        y: Math.floor((viewport?.height ?? 800) / 2)
      }
    });
    await expect(popup).toBeHidden();
    await expect(page).toHaveURL(urlBefore);
    const accountSummary = page.getByLabel("Account status").locator("summary");
    await accountSummary.click();
    await expect(popup).toBeVisible();
    await accountSummary.click();
    await expect(popup).toBeHidden();
    await accountSummary.click();
    await expect(popup).toBeVisible();
    await closeButton.click();
    await expect(popup).toBeHidden();
  } else {
    await expect(closeButton).toBeHidden();
    await expect(backdrop).toBeHidden();
  }
});

test("selection and snooze survive a same-tab reload", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const snoozed = reviewRowByTitle(page, "Review neighborhood permit brief");
  await snoozed
    .getByRole("button", { name: "Snooze review", exact: true })
    .click();
  await expect(snoozed).toContainText("snoozed");
  await page
    .locator(
      isMobile
        ? ".compact-selection-button"
        : ".review-controls .selection-mode-button"
    )
    .click();
  const selected = reviewRowByTitle(page, "Choose follow-up window");
  await selected.getByRole("checkbox").check();
  await expect(selected.getByRole("checkbox")).toBeChecked();

  await page.reload();
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(
    page.locator(
      isMobile
        ? ".compact-selection-button"
        : ".review-controls .selection-mode-button"
    )
  ).toHaveAttribute("aria-pressed", "true");
  await expect(selected.getByRole("checkbox")).toBeChecked();
  await expect(snoozed).toContainText("snoozed");
  await expect(page.locator("article.review-row").last()).toContainText(
    "Review neighborhood permit brief"
  );
});

test("authenticated review workspace renders content actions and preserves controls across detail navigation", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");

  await expect(
    page.getByRole("heading", { name: "Needs review" })
  ).toBeVisible();
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(page.getByLabel("Account status")).toBeVisible();
  if (isMobile) {
    await expect(
      page.locator(".review-controls .selection-mode-button")
    ).toBeHidden();
    await expect(page.locator(".compact-selection-button")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Review tools" })
    ).toBeVisible();
    await expect(page.locator(".review-controls")).toBeHidden();
    await openReviewTools(page);
    await expect(page.locator(".review-controls")).toBeVisible();
    const shellGeometry = await page
      .locator(".human-workspace")
      .evaluate(() => {
        const appBar = document
          .querySelector(".app-bar")!
          .getBoundingClientRect();
        const account = document
          .querySelector(".app-account")!
          .getBoundingClientRect();
        const workspace = document
          .querySelector(".workspace-body")!
          .getBoundingClientRect();
        const search = document
          .querySelector(".review-search")!
          .getBoundingClientRect();
        const filters = document
          .querySelector(".filter-controls")!
          .getBoundingClientRect();
        const tools = document
          .querySelector(".mobile-tools-button")!
          .getBoundingClientRect();
        const selection = document
          .querySelector(".compact-selection-button")!
          .getBoundingClientRect();
        return {
          accountBottom: account.bottom,
          appBarBottom: appBar.bottom,
          filterTop: filters.top,
          searchTop: search.top,
          toolsTop: tools.top,
          toolsBottom: tools.bottom,
          selectionTop: selection.top,
          workspaceCenter: workspace.left + workspace.width / 2,
          viewportCenter: window.innerWidth / 2
        };
      });
    expect(shellGeometry.accountBottom).toBeLessThanOrEqual(
      shellGeometry.appBarBottom
    );
    expect(shellGeometry.workspaceCenter).toBeCloseTo(
      shellGeometry.viewportCenter,
      0
    );
    expect(shellGeometry.filterTop).toBeGreaterThan(shellGeometry.searchTop);
    expect(shellGeometry.selectionTop).toBeCloseTo(shellGeometry.toolsTop, 0);
    expect(shellGeometry.searchTop).toBeGreaterThan(shellGeometry.toolsBottom);
  } else {
    await expect(
      page.locator(".review-controls .selection-mode-button")
    ).toBeVisible();
    await expect(page.locator(".compact-selection-button")).toBeHidden();
  }
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toBeVisible();
  await reviewLinkByTitle(page, "Review neighborhood permit brief").click();
  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(detail.getByText("Confidence")).toBeVisible();
  await expect(detail.getByText("82%")).toBeVisible();
  await expect(detail).not.toContainText("82%%");
  await expect(detail).toContainText(
    "No source-system action is performed here."
  );
  await expect(
    detail.locator(".detail-meta").getByRole("link", { name: "Open context" })
  ).toHaveAttribute("href", "https://example.com/context/steward-brief-101");
  const closeBox = await detail
    .getByRole("button", { name: "Close detail" })
    .boundingBox();
  const stepperBox = await detail
    .getByRole("navigation", { name: "Review navigation" })
    .boundingBox();
  expect(closeBox).not.toBeNull();
  expect(stepperBox).not.toBeNull();
  expect(closeBox?.x ?? 0).toBeGreaterThan(stepperBox?.x ?? 0);
  await expect(
    reviewDecisionSurface(
      page,
      isMobile,
      "Review neighborhood permit brief"
    ).getByRole("button", { name: "Approve permit brief" })
  ).toBeEnabled();
  await openSecondaryActions(page);
  await expect(
    page.getByRole("button", { name: "Request edit" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Set review lane" })
  ).toBeVisible();

  await page.goto("/human");
  await openReviewTools(page);

  await choosePrimarySort(page, "Last updated");
  await expect(
    reviewLinkByTitle(page, "Payments smoke check failed after deploy")
  ).toBeVisible();
  await choosePrimarySort(page, "Priority");

  await reviewRowByTitle(page, "Review neighborhood permit brief")
    .getByRole("button", { name: "Snooze" })
    .click();
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief")
  ).toContainText("snoozed");
  await reviewLinkByTitle(page, "Choose follow-up window").click();
  await expect(page).toHaveURL(/item=00000000-0000-4000-8000-000000000512/);
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(
    page.getByRole("button", { name: "Pick date", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Pick date and time" })
  ).toBeVisible();

  await page.getByRole("button", { name: "Close detail", exact: true }).click();
  await expect(page).not.toHaveURL(/item=/);
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  await openReviewTools(page);
  await page.getByRole("textbox", { name: "Search" }).fill("follow-up");
  await expect(page.getByRole("textbox", { name: "Search" })).toHaveValue(
    "follow-up"
  );
  await expect(page).toHaveURL(/search=follow-up/);
  await expect(
    reviewLinkByTitle(page, "Choose follow-up window")
  ).toBeVisible();
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toHaveCount(0);

  await page.getByRole("textbox", { name: "Search" }).fill("");
  await openPrimaryNavigation(page);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).not.toHaveURL(/search=/);
  await expect(
    reviewLinkByTitle(page, "GitHub security digest for archived repositories")
  ).toBeVisible();
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toHaveCount(0);
  await reviewLinkByTitle(
    page,
    "GitHub security digest for archived repositories"
  ).click();
  await expect(page).toHaveURL(/item=00000000-0000-4000-8000-000000000517/);
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  if (isMobile) {
    await page
      .getByRole("button", { name: "Close detail", exact: true })
      .click();
    await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  }
  await openPrimaryNavigation(page);
  await expect(page.getByRole("link", { name: "History" })).toHaveAttribute(
    "aria-current",
    "page"
  );
  await expect(
    reviewLinkByTitle(page, "GitHub security digest for archived repositories")
  ).toBeVisible();
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toHaveCount(0);
});

test("wide touch dismissal restores review popover focus after release", async ({
  page,
  hasTouch
}) => {
  test.skip(!hasTouch, "Requires a touch screen");
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const touch = await page.context().newCDPSession(page);
  for (const label of ["Filter", "Sort: Priority"]) {
    const trigger = page.getByLabel(label, { exact: true });
    await trigger.tap();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const heading = page.getByRole("heading", { name: "Needs review" });
    const box = await heading.boundingBox();
    if (!box) throw new Error("Missing queue heading");
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + 5, y: box.y + 5 }]
    });
    // A quick tap can finish before the first frame after pointerdown.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: []
    });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
  }
});

test("primary navigation and queue disclosures behave consistently", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");

  await openPrimaryNavigation(page);
  const primary = page.getByRole("navigation", { name: "Primary" });
  await expect(
    primary.getByRole("link", { name: "Review queue" })
  ).toHaveAttribute("aria-current", "page");
  await expect(primary.getByRole("link", { name: "History" })).toHaveAttribute(
    "href",
    /status=answered/
  );

  const more = page.locator("details.row-overflow").first();
  await more.locator("summary").click();
  await expect(
    more.getByRole("button", { name: "Copy link", exact: true })
  ).toBeVisible();
  await more.locator("summary").click();

  const account = page.getByLabel("Account status");
  await account.locator("summary").click();
  await expect(account).toHaveAttribute("open", "");

  await account.locator("summary").click();
  await expect(account).not.toHaveAttribute("open", "");
  await openReviewTools(page);
  for (const [name, label, otherLabel] of [
    ["Filter", "Filter", "Sort: Priority"],
    ["Sort", "Sort: Priority", "Filter"]
  ]) {
    const trigger = page.getByLabel(label, { exact: true });
    const dialog = page.getByRole("dialog", { name: `${name} reviews` });
    await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(dialog).toBeVisible();
    const otherTrigger = page.getByLabel(otherLabel, { exact: true });
    await otherTrigger.press("j");
    await expect(otherTrigger).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    // Activate without native mouse focus, as in browsers that skip button focus.
    await trigger.dispatchEvent("click");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(trigger).toBeFocused();
    if (name === "Filter") {
      await trigger.click();
      await dialog.getByLabel("Close filter menu").press("Enter");
      await expect(trigger).toBeFocused();
    }

    await trigger.click();
    const scrim = page.getByLabel(`Dismiss ${name.toLowerCase()} panel`);
    if (isMobile) {
      await expect(scrim).toBeVisible();
      await scrim.tap({ position: { x: 10, y: 10 } });
    } else {
      const search = page.getByRole("textbox", { name: "Search" });
      await search.click();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(search).toBeFocused();

      await trigger.click();
      await page.getByRole("heading", { name: "Needs review" }).click();
    }
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    await page.keyboard.press(name === "Filter" ? "j" : "ArrowDown");
    await expect(page.locator(".review-list .row-link").first()).toBeFocused();
  }

  const rowDisclosure = page.locator("details.row-overflow").first();
  await rowDisclosure.locator("summary").click();
  await expect(rowDisclosure).toHaveAttribute("open", "");
  await expect(account).not.toHaveAttribute("open", "");

  await page.getByRole("heading", { name: "Needs review" }).click();
  await expect(rowDisclosure).not.toHaveAttribute("open", "");

  const accountSummary = account.locator("summary");
  await accountSummary.click();
  await page.keyboard.press("Escape");
  await expect(account).not.toHaveAttribute("open", "");
  await expect(accountSummary).toBeFocused();
});

test("a mobile row menu scrolls behind the sticky header", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 740 });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await page
    .getByLabel(/^More actions for/)
    .first()
    .click();
  const menu = page.locator(".row-overflow-menu:visible");
  await expect(menu.getByRole("button", { name: "Copy link" })).toBeVisible();
  await menu.evaluate((element) => {
    window.scrollBy({
      top: element.getBoundingClientRect().top - 18,
      behavior: "instant"
    });
  });
  const overlappingPoint = await menu.evaluate((element) => {
    const { x, y, width } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + 15 };
  });
  const header = page.locator(".app-bar");
  expect(overlappingPoint.y).toBeGreaterThan(0);
  expect(overlappingPoint.y).toBeLessThan((await header.boundingBox())!.height);
  expect(
    await header.evaluate(
      (element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
      overlappingPoint
    )
  ).toBe(true);
});

test("review queue and history remain disjoint", async ({ page }) => {
  await page.goto("/human?status=all");

  await expect(
    page.getByRole("heading", { name: "Needs review" })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Status:/ })).toHaveCount(0);
  await expect(
    reviewLinkByTitle(page, "GitHub security digest for archived repositories")
  ).toHaveCount(0);

  const queueRows = page.locator("article.review-row");
  await expect(queueRows).toHaveCount(8);
  await expect(queueRows.locator(".inline-actions")).toHaveCount(8);

  await openPrimaryNavigation(page);
  await page.getByRole("link", { name: "History" }).click();
  await expect(
    page.getByRole("heading", { name: "Answered reviews" })
  ).toBeVisible();
  await expect(page.locator("article.review-row")).toHaveCount(2);
  await expect(page.locator(".inline-actions")).toHaveCount(0);
  await expect(page.locator(".row-actions")).toHaveCount(2);
  await expect(page.locator(".row-actions").first()).toBeHidden();
  await expect(
    page.getByRole("link", { name: "Return to review queue" })
  ).toBeVisible();
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toHaveCount(0);
});

test("the document scrolls through the queue to pagination and reports shown and total counts", async ({
  page
}) => {
  await page.goto("/human?fixture_dataset=pagination");

  const queue = page.locator(".queue-scroll");
  const pagination = page.getByRole("navigation", { name: "Review pages" });
  await expect(queue).toBeVisible();
  await expect(pagination).toBeVisible();
  await expect(page.getByLabel("Current view summary")).toHaveText(
    /100\s*shown of 109 matching reviews/
  );
  await expect(page.getByLabel("Current view summary")).not.toContainText(
    "of 100 remaining"
  );
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollHeight > window.innerHeight
      )
    )
    .toBe(true);
  await expect
    .poll(() =>
      queue.evaluate(
        (element) => element.scrollHeight <= element.clientHeight + 1
      )
    )
    .toBe(true);
  await pagination.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const geometry = await page.locator(".queue-pane").evaluate((pane) => {
    const queue = pane.querySelector(".queue-scroll")!.getBoundingClientRect();
    const pagination = pane
      .querySelector(".review-pagination")!
      .getBoundingClientRect();
    const buttons = [
      ...pane.querySelectorAll<HTMLButtonElement>(".review-pagination button")
    ].map((button) => button.getBoundingClientRect());
    return {
      queueBottom: queue.bottom,
      paginationTop: pagination.top,
      paginationBottom: pagination.bottom,
      paneBottom: pane.getBoundingClientRect().bottom,
      buttonTops: buttons.map((button) => button.top),
      buttonBottoms: buttons.map((button) => button.bottom)
    };
  });
  expect(geometry.paginationTop).toBeGreaterThanOrEqual(
    geometry.queueBottom - 1
  );
  expect(geometry.paginationBottom).toBeLessThanOrEqual(
    geometry.paneBottom + 1
  );
  expect(geometry.buttonTops[0]).toBeCloseTo(geometry.buttonTops[1] ?? 0, 0);
  expect(geometry.buttonBottoms[0]).toBeCloseTo(
    geometry.buttonBottoms[1] ?? 0,
    0
  );
  await pagination.getByRole("button", { name: "Next 100" }).click();
  await expect(page.getByLabel("Current view summary")).toHaveText(
    /9\s*shown of 109 matching reviews/
  );
  await page.goto(
    "/human?fixture_dataset=pagination&search=Beyond%20one%20hundred"
  );
  await expect(page.getByLabel("Current view summary")).toHaveText(
    /1\s*shown of 1 matching reviews/
  );
  await page.goto("/human?fixture_dataset=pagination&page=99");
  await expect(page.getByLabel("Current view summary")).toHaveText(
    /0\s*shown of 109 matching reviews/
  );
});

test("review rows keep the canonical responsive topology across documented breakpoints", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "One desktop browser covers explicit viewport changes");

  await page.goto("/human");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const body = element
          .querySelector(".row-body")!
          .getBoundingClientRect();
        const actions = element
          .querySelector(".row-actions")!
          .getBoundingClientRect();
        return actions.left >= body.right;
      })
    )
    .toBe(true);

  await page.setViewportSize({ width: 768, height: 900 });
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const body = element
          .querySelector(".row-body")!
          .getBoundingClientRect();
        const actions = element
          .querySelector(".row-actions")!
          .getBoundingClientRect();
        return actions.top >= body.bottom;
      })
    )
    .toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      row.evaluate((element) => {
        const summary = element
          .querySelector(".row-summary-link")!
          .getBoundingClientRect();
        const details = element
          .querySelector(".row-details-link")!
          .getBoundingClientRect();
        return details.top >= summary.bottom - 1;
      })
    )
    .toBe(true);
});

test("caller rich text renders as valid row markup without adding summary spacing", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "One desktop browser covers explicit viewport changes");

  await page.goto("/human");
  const rows = page.locator("article.review-row");
  await expect(rows.first()).toBeVisible();
  const flowInsidePhrasing = await rows.evaluateAll((elements) =>
    elements.flatMap((row) =>
      [
        ...row.querySelectorAll(
          "div, p, ul, ol, table, blockquote, pre, h3, h4, h5, h6"
        )
      ]
        .filter((element) => {
          const host = element.parentElement?.closest(
            "span, p, strong, em, b, i, u, code, label, button, time"
          );
          return host !== null && host !== undefined && row.contains(host);
        })
        .map((element) => element.outerHTML.slice(0, 120))
    )
  );
  expect(flowInsidePhrasing).toEqual([]);

  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const offsets = await row.evaluate((element) => {
      // The summary slot is a grid item, so child margins cannot collapse
      // through it in either the clamped or the narrow block layout.
      const summary = element
        .querySelector(".row-summary-link")!
        .getBoundingClientRect();
      const paragraph = element
        .querySelector(".row-proposal > p")!
        .getBoundingClientRect();
      return [
        paragraph.top - summary.top,
        summary.bottom - paragraph.bottom
      ].map((offset) => Math.round(Math.abs(offset)));
    });
    expect(offsets, `summary paragraph offsets at ${width}px`).toEqual([0, 0]);
  }
});

test("narrow review rows preserve complete decision context and actions", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "One desktop browser covers explicit viewport changes");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/human");

  const deployment = reviewRowByTitle(
    page,
    "Payments smoke check failed after deploy"
  );
  await expect(
    deployment.locator(".row-context .pill-visual > strong")
  ).toHaveText("1 failed");
  await expect(deployment.locator(".row-context .bar-track")).toHaveCount(0);
  await expect(deployment).toContainText(
    "Error rate and payment completion remain normal."
  );
  await expect(
    deployment.getByRole("link", { name: "Open safety note" })
  ).toBeVisible();
  await expect(
    deployment.getByRole("link", { name: "Keep release" })
  ).toHaveClass(/action-tone-success action-style-solid/);
  await expect(deployment.getByRole("link", { name: "Roll back" })).toHaveClass(
    /action-tone-danger action-style-outline/
  );

  await expect(
    reviewRowByTitle(page, "Reply to Meridian about the renewal delay")
  ).toContainText("the data-import rehearsal.");
});

test("narrow pill visuals stay inside their row context", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "One desktop browser covers the explicit phone width");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const deployment = reviewRowByTitle(
    page,
    "Payments smoke check failed after deploy"
  );
  const context = deployment.locator(".row-context");
  const pill = context.locator(".pill-visual");
  await expect(pill).toHaveAttribute("title", "1 failed");
  await pill.locator("strong").evaluate((label) => {
    label.textContent =
      "Net terms required — awaiting final finance authorization";
  });
  await expect
    .poll(async () => {
      const [contextBox, pillBox] = await Promise.all([
        context.boundingBox(),
        pill.boundingBox()
      ]);
      return Boolean(
        contextBox &&
        pillBox &&
        pillBox.x >= contextBox.x - 1 &&
        pillBox.x + pillBox.width <= contextBox.x + contextBox.width + 1
      );
    })
    .toBe(true);
});

test("desktop detail modal stays within a readable responsive measure", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "Desktop-only modal measure");

  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/human");
  await reviewLinkByTitle(page, "Review neighborhood permit brief").click();
  const detail = page.getByRole("region", { name: "Review detail" });
  await expect.poll(() => elementWidth(detail)).toBeGreaterThanOrEqual(640);
  // 69rem queue/modal cap at the 16px root used by the desktop project.
  await expect.poll(() => elementWidth(detail)).toBeLessThanOrEqual(69 * 16);
});

test("queue priority pills are visibly distinct without changing the caller accent tint", async ({
  page
}) => {
  const pillAppearance = (title: string) =>
    reviewRowByTitle(page, title)
      .locator(".row-priority")
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return [
          style.color,
          style.backgroundColor,
          style.borderTopStyle,
          style.borderTopColor
        ].join("|");
      });

  await page.goto("/human");
  // Both pending fixture rows use the orange caller accent; one is Urgent,
  // one is High.
  const rowTint = (title: string) =>
    reviewRowByTitle(page, title).evaluate(
      (element) => getComputedStyle(element).backgroundImage
    );
  await page.mouse.move(0, 0);
  expect(await rowTint("Reply to Meridian about the renewal delay")).toBe(
    await rowTint("Choose follow-up window")
  );

  const appearances = [
    await pillAppearance("Payments smoke check failed after deploy"),
    await pillAppearance("Publish the instruction-ablation result"),
    await pillAppearance("Maya Chen wants to connect")
  ];
  await page.goto("/human?status=answered");
  appearances.push(
    await pillAppearance("Confirm the electrician’s arrival window")
  );
  expect(new Set(appearances).size).toBe(4);
});

test("queue context links stay on one horizontally scrollable line and priority is visible", async ({
  page
}) => {
  await page.goto("/human");

  const row = reviewRowByTitle(
    page,
    "Payments smoke check failed after deploy"
  );
  const links = row.locator(".context-links a");
  await expect(links).toHaveCount(5);
  const strip = row.getByRole("group", { name: "Context links" });
  await expect(row.getByRole("button", { name: /Scroll links/ })).toHaveCount(
    0
  );
  await expect(strip).toHaveAttribute("tabindex", "0");
  await strip.hover();
  await page.mouse.wheel(200, 0);
  await expect
    .poll(() =>
      row.locator(".context-links").evaluate((element) => element.scrollLeft)
    )
    .toBeGreaterThan(0);
  await expect(
    links.getByText("Read the full production rollback safety procedure")
  ).toBeVisible();
  await expect
    .poll(() =>
      row.locator(".context-links").evaluate((context) => {
        const anchors = [...context.querySelectorAll("a")];
        const top = anchors[0].getBoundingClientRect().top;
        return (
          context.scrollWidth > context.clientWidth &&
          anchors.every(
            (link) =>
              Math.abs(link.getBoundingClientRect().top - top) <= 1 &&
              getComputedStyle(link).whiteSpace === "nowrap"
          )
        );
      })
    )
    .toBe(true);
  await links.last().focus();
  await expect
    .poll(() =>
      row.locator(".context-links").evaluate((element) => element.scrollLeft)
    )
    .toBeGreaterThan(0);
  await expect(links.last()).toBeFocused();
  await strip.hover();
  await page.mouse.wheel(10000, 0);
  await expect
    .poll(() =>
      strip.evaluate(
        (element) =>
          element.scrollWidth - element.clientWidth - element.scrollLeft
      )
    )
    .toBeLessThan(2);
  const lastBox = await links.last().boundingBox();
  const stripBox = await row.locator(".context-links").boundingBox();
  expect(lastBox!.x + lastBox!.width).toBeLessThanOrEqual(
    stripBox!.x + stripBox!.width + 1
  );
  await expect(row.locator(".row-priority")).toHaveText("Urgent");
  await expect(row.locator(".row-priority")).toBeVisible();
  expect(
    await row
      .locator(".row-priority")
      .evaluate((element) => element.getBoundingClientRect().width)
  ).toBeGreaterThan(30);
  const priority = await row.locator(".row-priority").boundingBox();
  const subtitle = await row.locator(".row-subtitle").boundingBox();
  const titleBox = await row.locator(".row-title").boundingBox();
  await expect(row.locator(".row-title-line > .row-priority")).toBeVisible();
  expect(priority!.y + priority!.height).toBeLessThanOrEqual(subtitle!.y + 1);
  if (Math.abs(priority!.y - titleBox!.y) < 6) {
    expect(priority!.x - titleBox!.x - titleBox!.width).toBeGreaterThanOrEqual(
      0
    );
    expect(priority!.x - titleBox!.x - titleBox!.width).toBeLessThan(12);
  }
  const snooze = reviewRowByTitle(
    page,
    "Review neighborhood permit brief"
  ).getByRole("button", {
    name: "Snooze review",
    exact: true
  });
  await expect(snooze).toHaveText("");
  await expect(snooze).toHaveAttribute("title", "Snooze review");
  expect(
    await row
      .locator(".row-priority")
      .evaluate((element) => getComputedStyle(element).borderRadius)
  ).toBe("999px");
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief").getByRole(
      "button",
      { name: /Scroll links/ }
    )
  ).toHaveCount(0);
});

test("copy identifier copies the caller reference and reports clipboard failures", async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copiedIdentifier: string }).copiedIdentifier =
            text;
        }
      }
    });
  });
  await page.goto("/human");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  await row
    .getByRole("button", { name: "Copy identifier", exact: true })
    .click();
  await expect(
    row.getByRole("button", { name: "Identifier copied", exact: true })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { copiedIdentifier: string }).copiedIdentifier
    )
  ).toBe("steward-brief-101");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Clipboard denied");
        }
      }
    });
  });
  await row
    .getByRole("button", { name: "Identifier copied", exact: true })
    .click();
  await expect(row.getByRole("alert")).toHaveText(
    "Could not copy identifier. Try again."
  );
  await expect(row.getByRole("textbox")).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "Dismiss", exact: true })
  ).toHaveCount(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(window, "copiedIdentifier");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copiedIdentifier: string }).copiedIdentifier =
            text;
        }
      }
    });
  });
  await row
    .getByRole("button", {
      name: "Could not copy identifier. Try again.",
      exact: true
    })
    .click();
  await expect(
    row.getByRole("button", { name: "Identifier copied", exact: true })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { copiedIdentifier: string }).copiedIdentifier
    )
  ).toBe("steward-brief-101");
  await expect(row.getByRole("alert")).toHaveCount(0);
});

test("routine reviews can be completed directly from the queue", async ({
  page
}) => {
  const humanPosts: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST") return;
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/human")) return;
    humanPosts.push(
      request.headers()["next-action"]
        ? "server-action"
        : url.pathname === "/human/mutations"
          ? "mutation"
          : `other:${url.pathname}`
    );
  });

  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);

  await openPrimaryNavigation(page);
  await expect(
    page.getByRole("link", { name: "Review queue" })
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Review detail" })).toHaveCount(
    0
  );

  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  await expect(
    row.getByRole("group", {
      name: /Quick actions for Review neighborhood permit brief/
    })
  ).toBeVisible();
  await row.getByRole("button", { name: "Approve permit brief" }).click();

  await expect(lastUndoButton(page, "Approve permit brief")).toBeVisible();
  await expect(page).not.toHaveURL(/notice=/);
  expect(humanPosts).toEqual(["mutation"]);

  const followUpRow = reviewRowByTitle(page, "Choose follow-up window");
  await followUpRow.scrollIntoViewIfNeeded();
  await followUpRow.getByRole("button", { name: "Approve follow-up" }).click();
  await expect(lastUndoButton(page, "Approve follow-up")).toBeVisible();
  await expect(lastUndoButton(page, "Approve permit brief")).toHaveCount(0);
  await expect(page).not.toHaveURL(/notice=/);
  expect(humanPosts).toEqual(["mutation", "mutation"]);
  await expect(page).not.toHaveURL(/item=/);
  await expect(
    page.getByRole("heading", { name: "Needs review" })
  ).toBeVisible();
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toHaveCount(0);
  await expect(reviewLinkByTitle(page, "Choose follow-up window")).toHaveCount(
    0
  );

  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Answered reviews" })
  ).toBeVisible();
  await expect(page.getByLabel("Current view summary")).toHaveText(
    /\d+\s*shown of \d+ matching reviews/
  );
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toBeVisible();
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief")
  ).toContainText("answeredDecision: Approve");
  await expect(reviewRowByTitle(page, "Choose follow-up window")).toContainText(
    "answeredDecision: Approve"
  );
});

test("queue actions preserve a bottom scroll position", async ({ page }) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const queue = page.locator(".queue-scroll");
  const lastQuickAction = queue
    .locator("form.inline-action-form button")
    .last();
  await lastQuickAction.scrollIntoViewIfNeeded();
  const scrollTopBeforeAction = await page.evaluate(() =>
    Math.round(window.scrollY)
  );
  expect(scrollTopBeforeAction).toBeGreaterThan(0);

  await lastQuickAction.click();
  await expect(lastUndoButton(page)).toBeVisible();
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(
    0
  );
});

test("a second queue action is retained while the first is synchronizing", async ({
  page
}) => {
  const firstRequestStarted = deferred();
  const releaseFirstResponse = deferred();
  let mutationRequests = 0;
  await page.route("**/human/mutations", async (route) => {
    mutationRequests += 1;
    if (mutationRequests === 1) {
      firstRequestStarted.resolve();
      await releaseFirstResponse.promise;
    }
    await route.continue();
  });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const firstAction = page.getByRole("button", {
    name: "Approve to send",
    exact: true
  });
  const secondAction = page.getByRole("button", {
    name: "Approve permit brief",
    exact: true
  });
  await firstAction.click();
  await firstRequestStarted.promise;
  await secondAction.click();

  await expect(firstAction).toBeHidden();
  await expect(secondAction).toBeHidden();
  await expect(
    page.getByLabel("Current view summary").getByText("6", { exact: true })
  ).toBeVisible();
  expect(
    mutationRequests,
    "The second intent should wait in the app journal while the first syncs."
  ).toBe(1);

  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(page).toHaveURL(/status=answered/);
  expect(
    mutationRequests,
    "Client navigation must preserve the queued writes."
  ).toBe(1);

  releaseFirstResponse.resolve();
  await expect
    .poll(() => mutationRequests, {
      message: "The queued second intent should synchronize after the first."
    })
    .toBe(2);
  await expect(lastUndoButton(page, "Approve permit brief")).toBeVisible();
  await expect(lastUndoButton(page, "Approve to send")).toHaveCount(0);
  await expect(
    reviewRowByTitle(page, "Reply to Meridian about the renewal delay")
  ).toContainText("answeredDecision: Approve to send");
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief")
  ).toContainText("answeredDecision: Approve");
});

test("last-action undo restores queue order", async ({ page }) => {
  const requestStarted = deferred();
  const releaseResponse = deferred();
  let mutationRequests = 0;
  await page.route("**/human/mutations", async (route) => {
    mutationRequests += 1;
    if (mutationRequests === 1) {
      requestStarted.resolve();
      await releaseResponse.promise;
    }
    await route.continue();
  });
  await page.goto("/human?sort=updated_at");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const title = "Review neighborhood permit brief";
  const row = reviewRowByTitle(page, title);
  const rows = page.locator("article.review-row");
  const originalIndex = await rows.evaluateAll(
    (nodes, expectedTitle) =>
      nodes.findIndex((node) => node.textContent?.includes(expectedTitle)),
    title
  );
  expect(originalIndex).toBeGreaterThanOrEqual(0);

  await row.getByRole("button", { name: "Approve permit brief" }).click();
  await requestStarted.promise;
  await expect(row).toBeHidden();

  releaseResponse.resolve();
  await lastUndoButton(page, "Approve permit brief").click();
  await expect(row).toBeVisible();
  const restoredIndex = await rows.evaluateAll(
    (nodes, expectedTitle) =>
      nodes.findIndex((node) => node.textContent?.includes(expectedTitle)),
    title
  );
  expect(restoredIndex).toBe(originalIndex);
});

for (const failure of [
  null,
  { code: "not_found", message: "Input item was not found." },
  {
    code: "input_not_pending",
    message: "Human answer creation requires a pending input item."
  },
  {
    code: "stale_input_revision",
    message: "Input item revision changed before the answer was submitted."
  }
]) {
  test(`re-answer after undo preserves queue membership after ${failure?.code ?? "success"}`, async ({
    page
  }) => {
    await page.goto("/human");
    await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
    const row = reviewRowByTitle(page, "Review neighborhood permit brief");
    const initialTitles = await page.locator(".row-title").allTextContents();
    const inputItemId = await row
      .locator('input[name="inputItemId"]')
      .first()
      .inputValue();
    await row.getByRole("button", { name: "Approve permit brief" }).click();
    await expect(lastUndoButton(page, "Approve permit brief")).toBeVisible();
    // Let the first answer reach the canonical queue before holding undo refreshes.
    await openReviewTools(page);
    await choosePrimarySort(page, "Title");
    await expect(
      page.getByRole("status").filter({ hasText: "View updated." })
    ).toContainText("Sorted by Title");
    await expect(row).toHaveCount(0);

    const releaseRefresh = deferred();
    let answeringAgain = false;
    await page.route("**/human**", async (route) => {
      if (route.request().method() === "POST" && answeringAgain && failure) {
        // For terminal failures, simulate another actor answering by advancing
        // the fixture's canonical state, but report this submission as rejected.
        // A revision conflict leaves the fixture pending at its canonical revision.
        const response =
          failure.code === "stale_input_revision"
            ? undefined
            : await route.fetch();
        await route.fulfill({
          response,
          status: failure.code === "not_found" ? 404 : 409,
          contentType: "application/json",
          body: JSON.stringify({
            ok: false,
            operation: "answer",
            inputItemIds: [inputItemId],
            ...failure
          })
        });
        return;
      }
      if (
        route.request().method() === "GET" &&
        route.request().headers()["rsc"] === "1"
      ) {
        await releaseRefresh.promise;
      }
      await route.continue();
    });
    try {
      await lastUndoButton(page, "Approve permit brief").click();
      await expect(
        row.getByRole("button", { name: "Approve permit brief" })
      ).toBeEnabled();
      answeringAgain = true;
      await row.getByRole("button", { name: "Approve permit brief" }).click();
      if (failure) {
        await expect(page.locator(".last-action-error")).toContainText(
          failure.message
        );
      } else {
        await expect(
          lastUndoButton(page, "Approve permit brief")
        ).toBeVisible();
      }
    } finally {
      releaseRefresh.resolve();
    }
    // Check the complete visible queue after a fresh server-rendered view,
    // then again after reload. Internal journal state is not the contract.
    await openReviewTools(page);
    await choosePrimarySort(page, "Last updated");
    await expect(
      page.getByRole("status").filter({ hasText: "View updated." })
    ).toContainText("Sorted by Last updated");
    const expectedTitles =
      failure?.code === "stale_input_revision"
        ? initialTitles
        : initialTitles.filter(
            (title) => title !== "Review neighborhood permit brief"
          );
    await expect
      .poll(async () =>
        (await page.locator(".row-title").allTextContents()).sort()
      )
      .toEqual([...expectedTitles].sort());
    if (failure?.code === "stale_input_revision") {
      await expect(
        row.getByRole("button", { name: "Approve permit brief" })
      ).toBeEnabled();
    } else {
      await expect(row).toHaveCount(0);
    }
    if (failure) {
      await expect(page.locator(".last-action-error")).toContainText(
        failure.message
      );
    }
    await page.reload();
    await expect
      .poll(async () =>
        (await page.locator(".row-title").allTextContents()).sort()
      )
      .toEqual([...expectedTitles].sort());
  });
}

test("review controls support type then priority compound sorting", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  await choosePrimarySort(page, "Type", { keepOpen: true });
  if (
    (await page.getByLabel("Sort: Type").getAttribute("aria-expanded")) !==
    "true"
  ) {
    await page.getByLabel("Sort: Type").click();
  }
  await page.getByRole("button", { name: "Add sort field" }).click();
  await expect(page.getByLabel("Sort 2 field")).toBeVisible();
  await expect(page.getByLabel("Sort 2 field")).toBeFocused();
  await expect(page).toHaveURL(/order=type%3Aasc/);
  await expect(page).toHaveURL(/order=priority%3Aasc/);
  await expect(page.getByLabel("Sort: Type → Priority")).toBeVisible();
  await expect(page.locator("article.review-row").first()).toContainText(
    "Decision Check"
  );
});

test("sort rules remain clickable and reorder by pointer and keyboard", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  await page.getByLabel("Sort: Priority").click();
  await page.getByRole("button", { name: "Add sort field" }).click();

  const secondaryHandle = page.getByRole("button", {
    name: "Reorder Type sort, position 2 of 2"
  });
  await secondaryHandle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByLabel("Sort: Type → Priority")).toBeVisible();
  await expect(page).toHaveURL(/order=type%3Aasc/);
  await expect(page).toHaveURL(/order=priority%3Aasc/);

  const primaryHandle = page.getByRole("button", {
    name: "Reorder Type sort, position 1 of 2"
  });
  const targetHandle = page.getByRole("button", {
    name: "Reorder Priority sort, position 2 of 2"
  });
  const primaryBox = await primaryHandle.boundingBox();
  const secondaryBox = await targetHandle.boundingBox();
  expect(primaryBox).not.toBeNull();
  expect(secondaryBox).not.toBeNull();
  await page.mouse.move(
    primaryBox!.x + primaryBox!.width / 2,
    primaryBox!.y + primaryBox!.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(
    secondaryBox!.x + secondaryBox!.width / 2,
    secondaryBox!.y + secondaryBox!.height / 2,
    { steps: 8 }
  );
  await page.mouse.up();
  await expect(page.getByLabel("Sort: Priority → Type")).toBeVisible();
  await expect(page).toHaveURL(/order=priority%3Aasc/);
  await expect(page).toHaveURL(/order=type%3Aasc/);

  await page.getByLabel("Sort 1 field").selectOption({ label: "Visual score" });
  await expect(page.getByLabel("Sort 1 field")).toBeFocused();
  await expect(page).toHaveURL(/order=visual_score%3Adesc/);
  await expect(page.getByLabel("Sort 1 direction")).toHaveValue("desc");
  await expect(
    page.getByText(/without a numeric score stay at the bottom/)
  ).toBeVisible();
  await expect(page.locator("article.review-row").nth(0)).toContainText(
    "Publish the instruction-ablation result"
  );
  await expect(page.locator("article.review-row").nth(1)).toContainText(
    "Review neighborhood permit brief"
  );
  await page.getByLabel("Sort 1 direction").selectOption("asc");
  await expect(page).toHaveURL(/order=visual_score%3Aasc/);
  await expect(page.locator("article.review-row").nth(0)).toContainText(
    "Categorize Cloudflare · $240.00"
  );
  await expect(page.locator("article.review-row").nth(1)).toContainText(
    "Choose follow-up window"
  );
  await page.getByLabel("Sort 2 field").selectOption({ label: "Caller" });
  await expect(page).toHaveURL(/order=caller%3Aasc/);
  await page.getByRole("button", { name: "Remove Caller sort" }).click();
  await expect(page.getByLabel("Sort 2 field")).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByLabel("Sort: Visual score")).toBeFocused();
});

test("review filters are visible, composable, removable, and reset pagination", async ({
  page
}) => {
  await page.goto("/human?fixture_dataset=pagination&page=2");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  await page.getByLabel("Filter", { exact: true }).click();
  await page.getByRole("checkbox", { name: "High" }).check();
  await expect(page).toHaveURL(/priority=high/);
  await expect(page).not.toHaveURL(/page=2/);

  await page.getByRole("checkbox", { name: "Research Question" }).check();
  await expect(page).toHaveURL(/type=Research\+Question/);
  await expect(page.getByLabel("Filter, 2 applied")).toBeVisible();
  await expect(page.getByLabel("Applied filters")).toContainText(
    "Priority: High"
  );
  await expect(page.getByLabel("Applied filters")).toContainText(
    "Type: Research Question"
  );
  await expect(page.locator("article.review-row")).toHaveCount(0);

  await page.getByRole("button", { name: "Close filter menu" }).click();
  await page
    .getByRole("button", { name: "Remove Type: Research Question filter" })
    .click();
  await expect(page).not.toHaveURL(/type=Research/);
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page).not.toHaveURL(/priority=/);
  await expect(page.getByLabel("Applied filters")).toHaveCount(0);
});

test("sort control supports every field and arbitrary priority changes", async ({
  page
}) => {
  await page.goto("/human");
  await openReviewTools(page);
  await page.getByLabel("Sort: Priority").click();

  const addSort = page.getByRole("button", { name: "Add sort field" });
  const firstField = await page.getByLabel("Sort 1 field").boundingBox();
  const initialAddButton = await addSort.boundingBox();
  expect(firstField).not.toBeNull();
  expect(initialAddButton).not.toBeNull();
  expect(initialAddButton!.x).toBeCloseTo(firstField!.x, 0);

  for (let rank = 2; rank <= 8; rank += 1) {
    await addSort.click();
    await expect(page.getByLabel(`Sort ${rank} field`)).toBeFocused();
    if (rank === 2) {
      const secondField = await page.getByLabel("Sort 2 field").boundingBox();
      const multiAddButton = await addSort.boundingBox();
      expect(secondField).not.toBeNull();
      expect(multiAddButton).not.toBeNull();
      expect(multiAddButton!.x).toBeCloseTo(secondField!.x, 0);
    }
  }
  await expect(
    page.getByRole("button", { name: "Add sort field" })
  ).toHaveCount(0);
  const fields = await page
    .locator(".sort-rule-fields > .sort-select:first-child select")
    .evaluateAll((selects) =>
      selects.map((select) => (select as HTMLSelectElement).value)
    );
  expect(new Set(fields).size).toBe(8);

  const lastHandle = page.getByRole("button", {
    name: "Reorder Last updated sort, position 8 of 8"
  });
  await lastHandle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(
    page.getByRole("button", {
      name: "Reorder Last updated sort, position 7 of 8"
    })
  ).toBeFocused();

  await page.getByRole("button", { name: "Remove Created sort" }).click();
  await expect(page.getByLabel("Sort 8 field")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add sort field" })
  ).toBeVisible();
});

test("sort rules own their direction and reset it when the field changes", async ({
  page
}) => {
  await page.goto("/human");
  await openReviewTools(page);
  await page.getByLabel("Sort: Priority").click();
  await page.getByLabel("Sort 1 direction").selectOption("desc");
  await expect(page).toHaveURL(/order=priority%3Adesc/);
  await page.getByLabel("Sort 1 field").selectOption({ label: "Type" });
  await expect(page).toHaveURL(/order=type%3Aasc/);
  await expect(page.getByLabel("Sort 1 direction")).toHaveValue("asc");
});

test("canonical search and status navigation preserve pending view changes", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  const search = page.getByRole("textbox", { name: "Search" });
  await search.fill("follow-up ");
  await expect(search).toHaveValue("follow-up ");
  const filterTrigger = page.getByLabel("Filter", { exact: true });
  await filterTrigger.click();
  await expect(filterTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("dialog", { name: "Filter reviews" })
  ).toBeVisible();
  const highFilter = page.getByRole("checkbox", { name: "High" });
  await highFilter.check();
  await expect(highFilter).toBeChecked();
  await expect(page).toHaveURL(/search=follow-up(?:&|$)/);
  await expect(page).not.toHaveURL(/follow-up\+/);
  await expect(page).toHaveURL(/priority=high/);
  await page.getByRole("button", { name: "Done" }).click();
  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(page).toHaveURL(/status=answered/);
  await expect(page).toHaveURL(/search=follow-up/);
  await expect(page).toHaveURL(/priority=high/);

  await page.goBack();
  await expect(page).not.toHaveURL(/status=answered/);
  await expect(page).toHaveURL(/search=follow-up/);
  await expect(page).toHaveURL(/priority=high/);
});

test("an answer that cannot reach the server is retried, then rolled back", async ({
  page
}) => {
  let attempts = 0;
  let retryStarted = () => {};
  let finishRetry = () => {};
  const retry = new Promise<void>((resolve) => (retryStarted = resolve));
  const retryFinished = new Promise<void>((resolve) => (finishRetry = resolve));
  await page.route("**/human/mutations", async (route) => {
    attempts += 1;
    if (attempts === 2) {
      retryStarted();
      await retryFinished;
    }
    return route.abort();
  });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const row = reviewRowByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  );
  await row.getByRole("button", { name: "Approve to send" }).click();
  // One failed attempt is not an outcome: while its retry is under way the
  // answer stays applied and undoable, and nothing is reported.
  await retry;
  await expect(row).toBeHidden();
  await expect(lastActionError(page)).toHaveCount(0);
  await expect(lastUndoButton(page, "Approve to send")).toBeVisible();

  // No attempt reported an outcome, so the message does not claim a failure.
  finishRetry();
  await expect(lastActionError(page)).toHaveText(
    /^Save not confirmed for “.+”: Agent Outbox could not be reached/
  );
  expect(attempts).toBe(3);
  await expect(row).toBeVisible();
  await expect(lastUndoButton(page)).toHaveCount(0);
});

test("last-action undo from History does not leave a pending snapshot in History", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const row = reviewRowByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  );
  await row.getByRole("button", { name: "Approve to send" }).click();
  await expect(lastUndoButton(page, "Approve to send")).toBeVisible();

  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(page).toHaveURL(/status=answered/);
  await expect(row).toBeVisible();
  await lastUndoButton(page, "Approve to send").click();
  await expect(row).toHaveCount(0);
});

test("a failed optimistic queue action rolls back its local projection", async ({
  page
}) => {
  const requestStarted = deferred();
  const releaseFailure = deferred();
  await page.route("**/human/mutations", async (route) => {
    requestStarted.resolve();
    await releaseFailure.promise;
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        operation: "answer",
        code: "stale_input_revision",
        message: "The decision could not be saved.",
        inputItemIds: ["00000000-0000-4000-8000-000000000501"]
      })
    });
  });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const row = reviewRowByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  );
  await row.getByRole("button", { name: "Approve to send" }).click();
  await requestStarted.promise;
  await expect(row).toBeHidden();

  releaseFailure.resolve();
  await expect(row).toBeVisible();
  await expect(lastActionError(page)).toContainText(
    "The decision could not be saved."
  );
});

test("human mutation transport rejects cross-origin requests", async ({
  page
}) => {
  const response = await page.request.post("/human/mutations", {
    headers: { Origin: "https://attacker.example" },
    multipart: { _operation: "answer" }
  });
  expect(response.status()).toBe(403);
  await expect(response.json()).resolves.toMatchObject({
    ok: false,
    code: "invalid_request"
  });
});

test("human mutation transport rejects malformed bodies as invalid requests", async ({
  page,
  baseURL
}) => {
  const response = await page.request.post("/human/mutations", {
    headers: {
      Origin: new URL(baseURL ?? "").origin,
      "Content-Type": "multipart/form-data; boundary=x"
    },
    data: "not a form"
  });
  expect(response.status()).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    ok: false,
    code: "invalid_request"
  });
});

test("review actions disappear within 20 ms without shifting the workspace", async ({
  page
}) => {
  const actionRequestStarted = deferred();
  const releaseActionResponse = deferred();
  await page.route("**/human**", async (route) => {
    if (route.request().method() === "POST") {
      actionRequestStarted.resolve();
      await releaseActionResponse.promise;
    }
    await route.continue();
  });
  await page.addInitScript(() => {
    window.addEventListener(
      "click",
      () => {
        (
          window as Window & { __humanActionClickStartedAt?: number }
        ).__humanActionClickStartedAt = performance.now();
      },
      true
    );
  });
  await page.goto("/human?notice=answer_submitted");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  const approve = row.getByRole("button", { name: "Approve permit brief" });
  await expect(approve).toBeEnabled();
  await expect(lastUndoButton(page)).toHaveCount(0);
  const workspaceBody = page.locator(".workspace-body");
  const workspaceTopBeforeAction = await workspaceBody.evaluate(
    (element) => element.getBoundingClientRect().top
  );

  await approve.evaluate((button) => {
    const reviewRow = button.closest("article.review-row");
    const list = reviewRow?.closest("ol.review-list");
    const workspace = button.closest<HTMLElement>(".human-workspace");
    if (!reviewRow || !list || !workspace) {
      throw new Error("Review action latency test could not find its UI.");
    }
    const rowContainer = reviewRow.closest("li");
    if (!rowContainer) {
      throw new Error("Review action latency test could not find its row.");
    }
    const observer = new MutationObserver(() => {
      if (!rowContainer.isConnected) {
        const startedAt = (
          window as Window & { __humanActionClickStartedAt?: number }
        ).__humanActionClickStartedAt;
        if (startedAt === undefined) {
          throw new Error("Review action latency test missed the click event.");
        }
        workspace.dataset.actionResponseMs = String(
          performance.now() - startedAt
        );
        observer.disconnect();
      }
    });
    observer.observe(list, { childList: true });
    (button as HTMLButtonElement).click();
  });

  await actionRequestStarted.promise;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
  const responseMs = await page
    .locator(".human-workspace")
    .getAttribute("data-action-response-ms");

  expect(
    responseMs,
    "The reviewed row must respond before the held server action completes."
  ).not.toBeNull();
  expect(Number(responseMs)).toBeLessThanOrEqual(20);
  await expect(row).toBeHidden();
  expect(
    await workspaceBody.evaluate(
      (element) => element.getBoundingClientRect().top
    )
  ).toBe(workspaceTopBeforeAction);

  releaseActionResponse.resolve();
  await expect(lastUndoButton(page, "Approve permit brief")).toBeVisible();
  await expect(page.locator(".human-notice")).toHaveCount(0);
  expect(
    await workspaceBody.evaluate(
      (element) => element.getBoundingClientRect().top
    )
  ).toBe(workspaceTopBeforeAction);
});

test("human actions submit undo and narrow bulk actions through server actions", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);
  await page
    .getByRole("button", { name: /^(Select items|Bulk select)$/ })
    .click();
  const permitRow = reviewRowByTitle(page, "Review neighborhood permit brief");
  const followUpRow = reviewRowByTitle(page, "Choose follow-up window");
  await permitRow.getByRole("checkbox", { name: "Select review" }).check();
  const incompatibleRow = reviewRowByTitle(
    page,
    "Payments smoke check failed after deploy"
  );
  await incompatibleRow.scrollIntoViewIfNeeded();
  await incompatibleRow
    .getByRole("checkbox", { name: "Select review" })
    .check();
  await expect(page.locator('select[name="bulkActionValue"]')).toBeDisabled();
  await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  await incompatibleRow
    .getByRole("checkbox", { name: "Select review" })
    .uncheck();
  await followUpRow.getByRole("checkbox", { name: "Select review" }).check();
  await page
    .getByRole("button", { name: "Apply Approve permit brief" })
    .click();
  await expect(permitRow).toHaveCount(0);
  await expect(followUpRow).toHaveCount(0);
  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(
    reviewRowByTitle(page, "Review neighborhood permit brief")
  ).toContainText("answeredDecision: Approve");
  await expect(reviewRowByTitle(page, "Choose follow-up window")).toContainText(
    "answeredDecision: Approve"
  );

  await page.goto("/human?item=00000000-0000-4000-8000-000000000517");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(page.getByLabel("Answered state")).toContainText(
    "Answered with Archive"
  );
  const undoResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/human/mutations") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Undo answer" }).click();
  await undoResponse;

  await page.goto("/human?item=00000000-0000-4000-8000-000000000525");
  await expect(
    page.getByRole("button", { name: "Undo unavailable after caller read" })
  ).toBeDisabled();
});

test("undo from detail closes the modal before the server answers", async ({
  page
}) => {
  const actionRequestStarted = deferred();
  const releaseActionResponse = deferred();
  await page.route("**/human**", async (route) => {
    if (route.request().method() === "POST") {
      actionRequestStarted.resolve();
      await releaseActionResponse.promise;
    }
    await route.continue();
  });
  await page.goto("/human?item=00000000-0000-4000-8000-000000000517");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect(page.getByLabel("Answered state")).toContainText(
    "Answered with Archive"
  );
  expect(
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog.detail-modal");
      return dialog instanceof HTMLDialogElement && dialog.open;
    })
  ).toBe(true);

  await page.getByRole("button", { name: "Undo answer" }).click();
  await actionRequestStarted.promise;
  expect(
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog.detail-modal");
      return dialog instanceof HTMLDialogElement ? dialog.open : false;
    }),
    "Optimistic undo must close the detail modal so the queue is not left inert."
  ).toBe(false);
  expect(
    await page.evaluate(() => document.querySelector("[inert]") != null)
  ).toBe(false);

  releaseActionResponse.resolve();
  await expect(page.locator("#human-optimistic-status")).toHaveText("");
});

test("detail navigation shows immediate progress and closes before navigation finishes", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");

  const detailRequestStarted = deferred();
  const releaseDetailResponse = deferred();
  await page.route("**/human**", async (route) => {
    const request = route.request();
    if (
      request.method() === "GET" &&
      request.headers()["rsc"] === "1" &&
      request.url().includes("item=")
    ) {
      detailRequestStarted.resolve();
      await releaseDetailResponse.promise;
    }
    await route.continue();
  });

  const opening = reviewLinkByTitle(
    page,
    "Review neighborhood permit brief"
  ).click();
  await detailRequestStarted.promise;
  await expect(
    page.getByRole("dialog", {
      name: "Loading review details for Review neighborhood permit brief"
    })
  ).toBeVisible();
  releaseDetailResponse.resolve();
  await opening;

  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(detail).toBeVisible();
  if (!isMobile) {
    await expect
      .poll(async () => {
        const queueWidth = await page
          .locator(".queue-pane")
          .evaluate((element) => element.getBoundingClientRect().width);
        const detailWidth = await detail.evaluate(
          (element) => element.getBoundingClientRect().width
        );
        return Math.abs(queueWidth - detailWidth);
      })
      .toBeLessThanOrEqual(1);
  }

  const closeRequestStarted = deferred();
  const releaseCloseResponse = deferred();
  await page.unroute("**/human**");
  await page.route("**/human**", async (route) => {
    const request = route.request();
    if (
      request.method() === "GET" &&
      request.headers()["rsc"] === "1" &&
      !request.url().includes("item=")
    ) {
      closeRequestStarted.resolve();
      await releaseCloseResponse.promise;
    }
    await route.continue();
  });

  const closing = page
    .getByRole("button", { name: "Close detail", exact: true })
    .click();
  await closeRequestStarted.promise;
  await expect(page.locator("dialog.detail-modal")).toHaveCount(0);
  expect(await page.locator("[inert]").count()).toBe(0);
  releaseCloseResponse.resolve();
  await closing;
});

test("cancelling delayed detail navigation keeps the queue closed and usable", async ({
  page
}) => {
  await page.goto("/human");

  const detailRequestStarted = deferred();
  const releaseDetailResponse = deferred();
  await page.route("**/human**", async (route) => {
    const request = route.request();
    if (
      request.method() === "GET" &&
      request.headers()["rsc"] === "1" &&
      request.url().includes("item=")
    ) {
      detailRequestStarted.resolve();
      await releaseDetailResponse.promise;
    }
    await route.continue();
  });

  const opening = reviewLinkByTitle(
    page,
    "Review neighborhood permit brief"
  ).click();
  await detailRequestStarted.promise;
  const loading = page.getByRole("dialog", {
    name: "Loading review details for Review neighborhood permit brief"
  });
  await expect(loading).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(loading).toHaveCount(0);
  await expect(page).not.toHaveURL(/item=/);

  releaseDetailResponse.resolve();
  await opening;
  await expect(page.getByRole("region", { name: "Review detail" })).toHaveCount(
    0
  );
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("[inert]")).toHaveCount(0);
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toBeVisible();

  await reviewLinkByTitle(page, "Choose follow-up window").click();
  await expect(
    page.getByRole("region", { name: "Review detail" })
  ).toBeVisible();
});

test("failed file upload notice is not re-emitted by the browser", async ({
  page
}) => {
  const events = await interceptClientEvents(page);
  await page.goto("/human?item=00000000-0000-4000-8000-000000000511");

  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Attach evidence" }).click();
  await page.getByLabel("Evidence file").setInputFiles({
    name: "empty.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(0)
  });
  await page.getByRole("button", { name: "Attach evidence" }).click();

  await expect(lastActionError(page)).toContainText(
    "Could not save “Review neighborhood permit brief”: Action failed: invalid request."
  );
  await expect(
    reviewLinkByTitle(page, "Review neighborhood permit brief")
  ).toBeVisible();
  // The regression this guards against emitted from a post-hydration client
  // effect; assert emptiness only after hydration so a reintroduced emission
  // would land before the check and fail it.
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await expect.poll(() => events).toEqual([]);
});

test("reviews beyond the first 100 remain discoverable and reviewable", async ({
  page,
  isMobile
}) => {
  // This scenario intentionally spans several client navigations and a server
  // action. Keep each assertion's normal bounded wait while allowing for CI
  // scheduling across the complete workflow.
  test.slow();

  await page.goto("/human?fixture_dataset=pagination");
  await expect(page.getByRole("button", { name: "Next 100" })).toBeVisible();
  await page.getByRole("button", { name: "Next 100" }).click();
  await expect(page).toHaveURL(/page=2/);
  await reviewLinkByTitle(page, "Beyond one hundred review").click();
  await expect(
    page.getByRole("region", { name: "Review detail" })
  ).toContainText("Open and approve this item");
  const detail = page.getByRole("region", { name: "Review detail" });
  const decisionSurface = reviewDecisionSurface(
    page,
    isMobile,
    "Beyond one hundred review"
  );
  await expect(
    decisionSurface.getByRole("button", { name: "Approve" })
  ).toBeEnabled();
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  // Submitting from page 2 must land back on page 2, not a reset view.
  await decisionSurface.getByRole("button", { name: "Approve" }).click();
  await expect(lastUndoButton(page, "Approve")).toBeVisible();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  if (isMobile) {
    await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  }
  await openReviewTools(page);
  await page
    .getByRole("textbox", { name: "Search" })
    .fill("Beyond one hundred");
  await expect(page).toHaveURL(/search=Beyond\+one\+hundred/);
  await expect(page).not.toHaveURL(/page=2/);
  await expect(
    reviewLinkByTitle(page, "Beyond one hundred review")
  ).toHaveCount(0);

  await openPrimaryNavigation(page);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "History" })
    .click();
  await expect(page).toHaveURL(/status=answered/);
  await expect(
    reviewLinkByTitle(page, "Beyond one hundred review")
  ).toBeVisible();
});

test("review search sends one request after the trailing debounce", async ({
  page
}) => {
  await page.clock.install({ time: new Date("2026-07-11T08:00:00Z") });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await page.clock.pauseAt(new Date("2026-07-11T10:00:00Z"));
  const searchRequests = trackHumanSearchRequests(page);

  await openReviewTools(page);
  await page.getByRole("textbox", { name: "Search" }).fill("follow-up");
  expect(searchRequests).toHaveLength(0);
  await page.clock.runFor(299);
  expect(searchRequests).toHaveLength(0);
  await page.clock.runFor(1);

  await expect(page).toHaveURL(/search=follow-up/);
  await expect.poll(() => searchRequests.length).toBe(1);
});

test("Enter and the Search button submit immediately and cancel debounce", async ({
  page
}) => {
  await page.clock.install({ time: new Date("2026-07-11T08:00:00Z") });
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await page.clock.pauseAt(new Date("2026-07-11T10:00:00Z"));
  const searchRequests = trackHumanSearchRequests(page);
  await openReviewTools(page);
  const searchInput = page.getByRole("textbox", { name: "Search" });

  await searchInput.fill("follow-up");
  await searchInput.press("Enter");
  await expect(page).toHaveURL(/search=follow-up/);
  await expect.poll(() => searchRequests.length).toBe(1);
  await page.clock.runFor(300);
  expect(searchRequests).toHaveLength(1);

  await page
    .getByRole("textbox", { name: "Search" })
    .fill("neighborhood permit");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/search=neighborhood\+permit/);
  await expect.poll(() => searchRequests.length).toBe(2);
  await page.clock.runFor(300);
  expect(searchRequests).toHaveLength(2);

  await page.getByRole("textbox", { name: "Search" }).fill("summary");
  await choosePrimarySort(page, "Last updated");
  await expect(page).toHaveURL(/search=summary/);
  await expect(page).toHaveURL(/order=updated_at%3Adesc/);
  await expect.poll(() => searchRequests.length).toBe(3);
  await page.clock.runFor(300);
  expect(searchRequests).toHaveLength(3);

  await page.getByRole("textbox", { name: "Search" }).fill("follow-up");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/search=follow-up/);
  await page.getByRole("textbox", { name: "Search" }).fill("");
  await openPrimaryNavigation(page);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(/status=answered/);
  await expect(page).not.toHaveURL(/search=/);
  await page.clock.runFor(300);
  await expect(page).not.toHaveURL(/search=/);
});

test("uncaught browser error emits a content-safe client event", async ({
  page
}) => {
  page.off("pageerror", rethrowPageError);
  const events = await interceptClientEvents(page);
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");

  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent("error", { error: new Error("fixture browser failure") })
    );
  });

  await expect.poll(() => events).toEqual([{ name: "client_error" }]);
});

test("bulk actions only submit selected rows visible in the current filter", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openReviewTools(page);

  await page
    .getByRole("button", { name: /^(Select items|Bulk select)$/ })
    .click();
  await reviewRowByTitle(page, "Review neighborhood permit brief")
    .getByRole("checkbox", { name: "Select review" })
    .check();
  await reviewRowByTitle(page, "Choose follow-up window")
    .getByRole("checkbox", { name: "Select review" })
    .check();
  await expect(page.locator(".bulk-actions")).toContainText(
    "2 selected pending rows"
  );

  await openReviewTools(page);
  await page.getByRole("textbox", { name: "Search" }).fill("follow-up");
  await expect(page.locator(".bulk-actions")).toContainText(
    "1 selected pending row"
  );
  await expect(page.getByLabel("Compatible quick action")).toHaveCSS(
    "font-size",
    "18px"
  );
  await page.getByRole("button", { name: "Apply Approve follow-up" }).click();
  await expect(reviewRowByTitle(page, "Choose follow-up window")).toHaveCount(
    0
  );
});

function lastUndoButton(page: Page, action?: string) {
  return action
    ? page.getByRole("button", { name: `Undo “${action}”`, exact: true })
    : page.getByTestId("last-answer-undo");
}

function lastActionError(page: Page) {
  return page.locator(".last-action-error");
}

function reviewRowByTitle(page: Page, title: string) {
  return page.locator("article.review-row").filter({
    has: page.locator(".row-title", { hasText: title })
  });
}

function reviewLinkByTitle(page: Page, title: string) {
  return page.locator("a.row-details-link").and(
    page.getByRole("link", {
      name: `Open review details for ${title}`,
      exact: true
    })
  );
}

function reviewDecisionSurface(page: Page, isMobile: boolean, title: string) {
  void isMobile;
  void title;
  return page.getByRole("region", { name: "Review detail" });
}

async function elementWidth(locator: Locator) {
  return locator.evaluate((element) =>
    Math.round(element.getBoundingClientRect().width)
  );
}

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((innerResolve) => {
    resolve = () => innerResolve();
  });
  return { promise, resolve };
}

function postJson(request: Request) {
  const body = request.postData();
  return body ? JSON.parse(body) : null;
}

function trackHumanSearchRequests(page: Page) {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    // Optimized builds also prefetch links containing the current search.
    // Count submitted navigations, not speculative background fetches.
    if (
      url.pathname === "/human" &&
      url.searchParams.has("search") &&
      request.headers()["next-router-prefetch"] !== "1"
    ) {
      requests.push(url.toString());
    }
  });
  return requests;
}

async function openReviewTools(page: Page) {
  const button = page.getByRole("button", { name: "Review tools" });
  if ((await button.count()) === 0 || !(await button.isVisible())) {
    return;
  }
  if ((await button.getAttribute("aria-expanded")) !== "true") {
    await button.click();
  }
}

async function choosePrimarySort(
  page: Page,
  option: string,
  { keepOpen = false }: { keepOpen?: boolean } = {}
) {
  const trigger = page.getByLabel(/^Sort:/);
  if ((await trigger.getAttribute("aria-expanded")) !== "true") {
    await trigger.click();
  }
  await page.getByLabel("Sort 1 field").selectOption({ label: option });
  if (!keepOpen) {
    await page
      .getByRole("dialog", { name: "Sort reviews" })
      .getByRole("button", { name: "Done" })
      .click();
  }
}

async function openSecondaryActions(page: Page) {
  const disclosure = page.locator(".detail-pane .secondary-actions > summary");
  const open = await disclosure.evaluate(
    (summary) => (summary.parentElement as HTMLDetailsElement).open
  );
  if (!open) {
    await disclosure.click();
  }
}

async function interceptClientEvents(page: Page) {
  const events: Array<{ name: string; category?: string }> = [];
  await page.route("**/api/client-events", async (route) => {
    const body = postJson(route.request());
    if (body && Array.isArray(body.events)) {
      events.push(
        ...body.events.map((event: { name: string; category?: string }) => ({
          name: event.name,
          category: event.category
        }))
      );
    }
    await route.fulfill({ status: 204, body: "" });
  });
  return events;
}

test("popup controls cover typed response kinds", async ({ page }) => {
  async function restoreLastAnswer() {
    await lastUndoButton(page).click();
    await expect(lastUndoButton(page)).toHaveCount(0);
  }
  await page.goto("/human?item=00000000-0000-4000-8000-000000000511");

  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Attach evidence" }).click();
  await expect(page.locator(".file-drop-target")).toContainText(
    "Drop a file here"
  );
  await page.getByLabel("Evidence file").setInputFiles({
    name: "evidence.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("browser fixture file")
  });
  await page.getByRole("button", { name: "Attach evidence" }).click();
  await expect(lastUndoButton(page, "Attach evidence")).toBeVisible();
  await restoreLastAnswer();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000511");

  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Request edit" }).click();
  await page
    .getByLabel("Requested change")
    .fill("Tighten the handoff language.");
  await page.getByRole("button", { name: "Request edit" }).click();
  await expect(lastUndoButton(page, "Request edit")).toBeVisible();
  await restoreLastAnswer();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000511");
  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Set review lane" }).click();
  await page.getByLabel("Operations").check();
  await page.getByRole("button", { name: "Set review lane" }).click();
  await expect(lastUndoButton(page, "Set review lane")).toBeVisible();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await page.getByRole("button", { name: "Pick date", exact: true }).click();
  await page.getByLabel("Follow-up date").fill("2026-07-15");
  await expect(page.getByText(/Displayed timezone/)).toHaveCount(0);
  await expect(
    page.locator('input[name="response.display_timezone"]')
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Pick date" }).click();
  await expect(lastUndoButton(page, "Pick date")).toBeVisible();
  await restoreLastAnswer();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await page
    .getByRole("button", { name: "Pick zoned date", exact: true })
    .click();
  await page.getByLabel("Zoned follow-up date").fill("2026-07-15");
  await expect(
    page.getByText("Displayed timezone: America/New_York")
  ).toBeVisible();
  await expect(
    page.locator('input[name="response.display_timezone"]')
  ).toHaveValue("America/New_York");
  await page.getByRole("button", { name: "Pick zoned date" }).click();
  await expect(lastUndoButton(page, "Pick zoned date")).toBeVisible();
  await restoreLastAnswer();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await page.getByRole("button", { name: "Pick date and time" }).click();
  await page.getByLabel("Follow-up instant").fill("2026-07-16T09:30");
  await page.getByRole("button", { name: "Pick date and time" }).click();
  await expect(lastUndoButton(page, "Pick date and time")).toBeVisible();
  await restoreLastAnswer();

  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Select checks" }).click();
  await page.getByLabel("Facts reviewed").check();
  await page.getByLabel("Tone reviewed").check();
  await page.getByRole("button", { name: "Select checks" }).click();
  await expect(lastUndoButton(page, "Select checks")).toBeVisible();
});

test("free-text defaults outside the length bounds submit only after editing", async ({
  page
}) => {
  const mutations: Request[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/human/mutations")) mutations.push(request);
  });
  const cases = [
    {
      action: "Request edit",
      label: "Requested change",
      defaultValue: "Change: ",
      message: "Enter at least 10 characters.",
      edited: "Change: tighten the handoff language."
    },
    {
      action: "Add handoff note",
      label: "Handoff note",
      defaultValue:
        "Confirm the July 8 notice end date with the resident before handoff.",
      message: "Enter no more than 40 characters.",
      edited: "Confirm the July 8 notice end date."
    }
  ];

  for (const { action, label, defaultValue, message, edited } of cases) {
    await page.goto("/human?item=00000000-0000-4000-8000-000000000511");
    await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
    await openSecondaryActions(page);
    await page.getByRole("button", { name: action }).click();
    const field = page.getByLabel(label);
    await expect(field).toHaveValue(defaultValue);
    await expect(field).toHaveCSS("font-size", "18px");

    await page.getByRole("button", { name: action }).click();
    await expect(field).toHaveJSProperty("validationMessage", message);
    await expect(field).toBeVisible();

    await field.fill(edited);
    await expect(field).toHaveJSProperty("validationMessage", "");
    await page.getByRole("button", { name: action }).click();
    await expect(lastUndoButton(page, action)).toBeVisible();
    expect(mutations).toHaveLength(1);
    await lastUndoButton(page).click();
    await expect(lastUndoButton(page)).toHaveCount(0);
    mutations.length = 0;
  }
});

test("datetime bounds keep fold minutes native-valid and early years renderable", async ({
  page
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Pick fold time" }).click();
  const field = page.getByLabel("Fold instant");
  await expect(field).toHaveCSS("font-size", "18px");
  await expect(field).toHaveAttribute("min", "2026-11-01T01:45");
  await expect(field).toHaveAttribute("max", "2026-11-01T01:59");
  for (const [value, valid] of [
    ["2026-11-01T01:44", false],
    ["2026-11-01T01:45", true],
    ["2026-11-01T01:50", true],
    ["2026-11-01T01:59", true],
    ["2026-11-01T02:00", false]
  ] as const) {
    await field.fill(value);
    expect(
      await field.evaluate((input: HTMLInputElement) => input.checkValidity())
    ).toBe(valid);
  }
  await page.getByRole("button", { name: "Close action" }).click();
  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Pick early year" }).click();
  const early = page.getByLabel("Early instant");
  await expect(early).toHaveAttribute("min", "0999-01-01T00:00");
  await expect(early).toHaveAttribute("max", "0999-12-31T23:59");
  await early.fill("0999-01-01T00:00");
  expect(
    await early.evaluate((input: HTMLInputElement) => input.checkValidity())
  ).toBe(true);
  expect(pageErrors).toEqual([]);
});

test("row popup actions open a focused composer instead of the full detail", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");
  await reviewRowByTitle(page, "Choose follow-up window")
    .getByRole("link", { name: "Pick date", exact: true })
    .click();

  await expect(page).toHaveURL(/compose=pick_date/);
  const detail = page.getByRole("region", { name: "Review detail" });
  const field = detail.getByLabel("Follow-up date");
  await expect(field).toBeVisible();
  await expect(field).toHaveCSS("font-size", "18px");
  await expect(detail.getByText("Review summary")).toHaveCount(0);
  await expect(
    detail.getByRole("navigation", { name: "Review navigation" })
  ).toHaveCount(0);
  if (!isMobile) {
    await expect
      .poll(async () => {
        const queueWidth = await page
          .locator(".queue-pane")
          .evaluate((element) => element.getBoundingClientRect().width);
        const composerWidth = await detail.evaluate(
          (element) => element.getBoundingClientRect().width
        );
        return { composerWidth, queueWidth };
      })
      .toEqual({ composerWidth: 28 * 16, queueWidth: 69 * 16 });
  }

  await field.fill("2026-07-20");
  const paneBox = await detail.boundingBox();
  expect(paneBox).not.toBeNull();
  await page.mouse.move(paneBox!.x + paneBox!.width / 2, paneBox!.y + 24);
  await page.mouse.down();
  await page.mouse.move(8, 8);
  await page.mouse.up();
  await expect(page).toHaveURL(/compose=pick_date/);
  await expect(field).toHaveValue("2026-07-20");
});

test("canonical row visuals and popup constraints expose only supported semantics", async ({
  page,
  isMobile
}) => {
  await page.goto("/human");

  await expect
    .poll(() =>
      page.locator(".human-workspace").evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          canvas: style.getPropertyValue("--review-canvas").trim(),
          paper: style.getPropertyValue("--review-paper").trim()
        };
      })
    )
    .toEqual({ canvas: "#f6f5f1", paper: "#fcfcfa" });

  const numericRow = reviewRowByTitle(page, "Review neighborhood permit brief");
  await expect(numericRow.locator(".numeric-bar")).not.toHaveAttribute(
    "class",
    /signal|risk/
  );
  await expect(numericRow.locator(".bar-fill")).toHaveCSS(
    "background-color",
    "rgb(108, 105, 96)"
  );
  await expect(numericRow.getByLabel("Urgent priority")).toHaveText("Urgent");
  await expect(numericRow.locator(".row-link")).toHaveJSProperty(
    "tagName",
    "A"
  );
  await expect(numericRow.locator("a.row-link")).toHaveAttribute(
    "aria-label",
    "Open review details for Review neighborhood permit brief"
  );
  await expect(numericRow.locator("a.row-link")).toHaveAttribute(
    "href",
    /item=00000000-0000-4000-8000-000000000511/
  );
  await expect(numericRow.locator("a.row-link a")).toHaveCount(0);
  await expect(numericRow.locator(".row-summary-link")).toHaveJSProperty(
    "tagName",
    "DIV"
  );

  const uncoloredRow = reviewRowByTitle(
    page,
    "Which cost denominator should the benchmark use?"
  );
  await expect
    .poll(() =>
      uncoloredRow.evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--row-accent").trim()
      )
    )
    .toBe("#f2a347");

  const progressRow = reviewRowByTitle(page, "Choose follow-up window");
  await expect(progressRow.locator(".ring svg")).toHaveCount(0);
  await expect(progressRow.locator(".visual-unit")).toHaveText("checks");
  await progressRow.locator("a.row-link").click();
  await expect(page).toHaveURL(/item=00000000-0000-4000-8000-000000000512/);
  const uncoloredRing = page.locator(".detail-meta .progress-ring .ring");
  await expect(uncoloredRing).toBeVisible();
  await expect(uncoloredRing).toHaveCSS(
    "background-image",
    /rgb\(108, 105, 96\)/,
    { pseudo: "before" }
  );
  await page.getByRole("button", { name: "Close detail", exact: true }).click();
  await expect(page).not.toHaveURL(/item=/);

  const coloredProgressRow = reviewRowByTitle(
    page,
    "Publish the instruction-ablation result"
  );
  await expect(coloredProgressRow.locator(".bar-fill")).toHaveCSS(
    "background-color",
    "rgb(169, 81, 35)"
  );

  const pillRow = reviewRowByTitle(
    page,
    "Reply to Meridian about the renewal delay"
  );
  await expect(pillRow.locator(".pill-visual > strong")).toHaveText(
    "External · 3"
  );
  await expect(pillRow.locator(".pill-visual")).not.toContainText("Signal");
  await expect(pillRow.locator(".pill-visual")).toHaveCSS(
    "background-color",
    /color\(srgb/
  );
  await expect(pillRow.locator(".pill-visual")).toHaveCSS(
    "color",
    "rgb(169, 81, 35)"
  );

  const categoryVisual = reviewRowByTitle(
    page,
    "Categorize Cloudflare · $240.00"
  ).locator(".row-context .numeric-bar");
  await expect
    .poll(() =>
      categoryVisual.evaluate(
        (element) => element.scrollWidth <= element.clientWidth
      )
    )
    .toBe(true);

  if (isMobile) {
    await expect(progressRow.locator(".row-subtitle")).toHaveCSS(
      "-webkit-line-clamp",
      "2"
    );
  }

  await page.goto("/human?status=answered");
  const fallbackRow = reviewRowByTitle(
    page,
    "Confirm the electrician’s arrival window"
  );
  await expect(fallbackRow.locator(".row-time")).toHaveCount(0);
  await expect(fallbackRow.locator(".row-footer")).toContainText(
    "Decision: Approve reply"
  );
  const archiveVisual = reviewRowByTitle(
    page,
    "GitHub security digest for archived repositories"
  ).locator(".row-context .numeric-bar");
  await expect
    .poll(() =>
      archiveVisual.evaluate(
        (element) => element.scrollWidth <= element.clientWidth
      )
    )
    .toBe(true);
  await expect
    .poll(() =>
      fallbackRow.evaluate((row) => {
        const copyElement = row.querySelector<HTMLElement>(".row-copy")!;
        const copy =
          getComputedStyle(copyElement).display === "contents"
            ? row.querySelector(".row-link")!.getBoundingClientRect()
            : copyElement.getBoundingClientRect();
        const footer = row
          .querySelector(".row-footer")!
          .getBoundingClientRect();
        return {
          leftAligned: Math.abs(copy.left - footer.left) < 1,
          rightAligned: Math.abs(copy.right - footer.right) < 1
        };
      })
    )
    .toEqual({ leftAligned: true, rightAligned: true });

  await page.goto("/human?item=00000000-0000-4000-8000-000000000521");
  await page.getByRole("button", { name: "Choose category" }).click();
  await expect(
    page.locator('input[name="response.value"]:checked')
  ).toHaveCount(0);

  await page.goto("/human?item=00000000-0000-4000-8000-000000000512");
  await page.getByRole("button", { name: "Pick date and time" }).click();
  const datetime = page.getByLabel("Follow-up instant");
  await expect(datetime).toHaveAttribute("min", "2026-07-01T00:00");
  await expect(datetime).toHaveAttribute("max", "2026-07-31T23:59");
  await expect(datetime).toHaveAttribute("aria-describedby", /.+/);
  await expect(page.getByText("UTC datetime", { exact: true })).toBeVisible();
  await expect(page.getByText("Displayed timezone: UTC")).toBeVisible();
  await page.getByRole("button", { name: "Close action" }).click();

  await openSecondaryActions(page);
  await page.getByRole("button", { name: "Select checks" }).click();
  const multiSubmit = page.getByRole("button", {
    name: "Select checks"
  });
  await expect(page.getByText("Choose 1 to 2. 0 selected.")).toBeVisible();
  await expect(multiSubmit).toBeDisabled();
  await page.getByLabel("Facts reviewed").check();
  await expect(multiSubmit).toBeEnabled();
  await page.getByLabel("Tone reviewed").check();
  await expect(page.getByLabel("Sources reviewed")).toBeDisabled();

  await expect(
    page
      .getByRole("region", { name: "Review detail" })
      .getByText("Details", { exact: true })
  ).toBeVisible();
});

test("queue More menu lists caller overflow actions", async ({ page }) => {
  await page.goto("/human");
  const row = reviewRowByTitle(page, "Review neighborhood permit brief");
  await row.locator("details.row-overflow > summary").click();
  const menu = row.locator(".row-overflow-menu");
  await expect(menu.getByRole("link", { name: "Request edit" })).toBeVisible();
  await expect(
    menu.getByRole("link", { name: "Attach evidence" })
  ).toBeVisible();
  await expect(
    menu.getByRole("link", { name: "Set review lane" })
  ).toBeVisible();
  await expect(menu.getByText("Review remaining outcomes")).toHaveCount(0);

  await menu.getByRole("link", { name: "Request edit" }).click();
  await expect(page).toHaveURL(/compose=request_edit/);
  await expect(
    page.getByRole("dialog", { name: "Request edit" })
  ).toBeVisible();
});

test("answered queue rows hide overflow decision actions", async ({ page }) => {
  await page.goto("/human?status=answered");
  const row = reviewRowByTitle(
    page,
    "GitHub security digest for archived repositories"
  );
  const more = row.locator("details.row-overflow");
  await more.locator("summary").click();
  await expect(
    more.getByRole("button", { name: "Copy link", exact: true })
  ).toBeVisible();
  await expect(more.locator(".row-overflow-item")).toHaveCount(1);
  await expect(row.locator(".inline-actions")).toHaveCount(0);
  await expect(row).toContainText("Decision: Archive");
  await expect(row.locator("a.row-link a")).toHaveCount(0);
});

test("queue J and K move between rows and Enter opens details", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const rows = page.locator(".review-list .row-link");
  await expect(rows.first()).toBeVisible();

  await page.keyboard.press("j");
  await expect(rows.first()).toBeFocused();

  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();

  await page.keyboard.press("k");
  await expect(rows.first()).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/item=/);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("queue Enter shows the loading dialog while detail RSC is delayed", async ({
  page
}) => {
  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const firstRow = page.locator(".review-list .row-link").first();
  await expect(firstRow).toBeVisible();

  const detailRequestStarted = deferred();
  const releaseDetailResponse = deferred();
  await page.route("**/human**", async (route) => {
    const request = route.request();
    if (
      request.method() === "GET" &&
      request.headers()["rsc"] === "1" &&
      request.url().includes("item=")
    ) {
      detailRequestStarted.resolve();
      await releaseDetailResponse.promise;
    }
    await route.continue();
  });

  await page.keyboard.press("j");
  await expect(firstRow).toBeFocused();
  const title = (await firstRow.getAttribute("aria-label"))?.replace(
    /^Open review details for /,
    ""
  );
  expect(title).toBeTruthy();

  await page.keyboard.press("Enter");
  await detailRequestStarted.promise;
  await expect(
    page.getByRole("dialog", {
      name: `Loading review details for ${title}`
    })
  ).toBeVisible();
  releaseDetailResponse.resolve();
  await expect(
    page.getByRole("region", { name: "Review detail" })
  ).toBeVisible();
});

test("queue J does not steal typing from search or move past the last row", async ({
  page
}) => {
  await page.goto("/human");
  await openReviewTools(page);
  const search = page.getByRole("textbox", { name: "Search" });
  await expect(search).toHaveCSS("font-size", "18px");
  await search.click();
  await page.keyboard.press("j");
  await expect(search).toHaveValue("j");
  await expect(
    page.locator(".review-list .row-link").first()
  ).not.toBeFocused();

  await page.goto("/human");
  await expect(page.getByTestId("workspace-hydrated")).toHaveText("hydrated");
  const rows = page.locator(".review-list .row-link");
  await expect(rows.first()).toBeVisible();
  const count = await rows.count();
  await rows.last().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(count - 1)).toBeFocused();
});

test("mobile review navigation preserves the queue view", async ({
  page,
  isMobile
}) => {
  test.skip(!isMobile, "Mobile-only navigation contract");

  await page.goto("/human?status=pending&sort=updated_at");
  await expect(
    page.getByRole("region", { name: "Queue browser" })
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Review detail" })
  ).toBeHidden();

  await reviewLinkByTitle(page, "Review neighborhood permit brief").click();
  await expect(
    page.getByRole("region", { name: "Review detail" })
  ).toBeVisible();
  await page.getByRole("button", { name: "Close detail", exact: true }).click();

  await expect(page).toHaveURL(/order=updated_at%3Adesc/);
  await openPrimaryNavigation(page);
  await expect(
    page.getByRole("link", { name: "Review queue" })
  ).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("region", { name: "Queue browser" })
  ).toBeVisible();
});

test("deployment fixture renders hostile caller content inertly", async ({
  page
}) => {
  await page.goto("/human?item=00000000-0000-4000-8000-000000000523");

  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(detail).toContainText("fixtureUnsafeScript()");
  await expect(detail).toContainText("<CallerInjectedWidget />");
  await expect(
    detail.locator('script:has-text("fixtureUnsafeScript")')
  ).toHaveCount(0);
  await expect(detail.locator("foreignObject")).toHaveCount(0);
  await expect(
    detail.locator('video[src="https://example.com/movie.mp4"]')
  ).toHaveCount(0);
  await expect(
    detail.locator('form[action="https://example.com"]')
  ).toHaveCount(0);
  await expect(detail.locator("caller-injected-widget")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Blocked unsafe link" })
  ).toHaveCount(0);
  await openSecondaryActions(page);
  await expect(
    detail.getByRole("button", { name: "Unavailable upload" })
  ).toBeDisabled();

  const securityRow = page.locator("article.review-row", {
    has: page.locator('a[href*="item=00000000-0000-4000-8000-000000000523"]')
  });
  await expect(securityRow.locator(".review-accent")).toHaveCount(0);
  await expect(securityRow).not.toHaveAttribute("style", /url\(/i);
  await expect(detail.locator(".card-visual")).not.toHaveAttribute(
    "style",
    /caller-controlled/i
  );
  await expect(
    detail.getByText(/api key|manual key|archive|gmail/i)
  ).toHaveCount(0);
});

test("compose links do not open a composer for an unanswerable action", async ({
  page
}) => {
  await page.goto(
    "/human?item=00000000-0000-4000-8000-000000000523&compose=unavailable_upload"
  );

  const detail = page.getByRole("region", { name: "Review detail" });
  await expect(detail).toContainText("fixtureUnsafeScript()");
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await openSecondaryActions(page);
  await expect(
    detail.getByRole("button", { name: "Unavailable upload" })
  ).toBeDisabled();
});

test("fixture storyboard catalogs every use case at desktop tablet and phone widths", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "The storyboard itself is verified once on desktop.");

  await page.goto("/human/storyboard");
  await expect(
    page.getByRole("heading", { name: "Review neighborhood permit brief" })
  ).toBeVisible();
  await expect(page.getByText("10 review scenarios")).toBeVisible();
  for (const useCase of [
    "Email draft approval",
    "Email archive labeling",
    "LinkedIn connection request approval",
    "X post draft approval",
    "Financial categorization judgment",
    "Answer ambiguity without watching the run",
    "Resolve a failed automated check",
    "SMS reply and scheduling"
  ]) {
    await expect(
      page.getByRole("link", { name: new RegExp(useCase) })
    ).toBeVisible();
  }

  const frames = page.locator(".storyboard-viewport iframe");
  await expect(frames).toHaveCount(3);
  await expect(frames.nth(0)).toHaveAttribute("width", "1440");
  await expect(frames.nth(1)).toHaveAttribute("width", "834");
  await expect(frames.nth(2)).toHaveAttribute("width", "390");
  await expect(
    frames
      .nth(0)
      .contentFrame()
      .locator(".detail-pane")
      .getByText("Review neighborhood permit brief", { exact: true })
  ).toBeVisible();

  await page.getByRole("link", { name: /Email draft approval/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Reply to Meridian about the renewal delay"
    })
  ).toBeVisible();
  await expect(
    frames
      .nth(0)
      .contentFrame()
      .locator(".detail-pane")
      .getByText("Reply to Meridian about the renewal delay", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("default text", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Queue", exact: true }).click();
  await expect(page).toHaveURL(/mode=queue/);
  await expect(frames.nth(0)).toHaveAttribute(
    "src",
    /search=email%3Adraft%3Ameridian-renewal/
  );
});

test("fixture row-layout storyboard renders the row anatomy diagnostic", async ({
  page,
  isMobile
}) => {
  test.skip(isMobile, "The storyboard itself is verified once on desktop.");

  await page.goto("/human/storyboard?mode=layout");
  await expect(
    page.getByRole("heading", { name: "Review row slots" })
  ).toBeVisible();
  await expect(page.getByText("Row anatomy", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Back to queue/ })
  ).toHaveAttribute("href", "/human");
  await expect(
    page.getByRole("link", { name: /Open live viewport/ })
  ).toHaveCount(0);
});
