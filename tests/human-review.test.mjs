import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_BULK_HUMAN_ANSWER_ITEMS,
  parseBulkHumanAnswersForm,
  parseHumanAnswerForm,
  parseUndoHumanAnswerForm
} from "../src/server/human-action-form.ts";
import { validatedResponsePayload } from "../src/server/human-answer.ts";
import {
  humanReviewAccountBannerInTransaction,
  humanReviewDetailInTransaction,
  humanReviewDetailStatement,
  humanReviewPageInTransaction,
  humanReviewListStatement,
  humanReviewTypeOptionsStatement,
  runHumanReviewQueryCanary
} from "../src/server/human-review.ts";
import {
  browserFixtureReviewDetail,
  browserFixtureReviewPage,
  browserFixtureStoryboardDetails,
  browserFixtureStoryboardScenarios,
  humanBrowserFixtureEnabled
} from "../src/server/human-review-fixture.ts";
import {
  BROWSER_FIXTURE_REFERENCE_TIME,
  browserFixtureDesignReviewDetails
} from "../src/server/human-review-design-fixture.ts";
import {
  formatQueueTimestamp,
  localDateTimeBound,
  visualUnitSuffix
} from "../src/components/human/review-format.ts";
import * as apiErrors from "../src/server/api-errors.ts";
import * as humanReviewFixture from "../src/server/human-review-fixture.ts";
import { fixtureResolvedOutputResultId } from "../src/server/human-review-fixture.ts";
import { loadModuleForTest } from "./helpers/transpiled-module.mjs";
import {
  parseValidSubmission,
  richPublicInput,
  storedRowsFromSubmission
} from "./helpers/canonical-input.mjs";
import {
  isSupportedColor,
  SUPPORTED_LUCIDE_ICON_NAMES
} from "../src/shared/input-schema-rules.ts";
import {
  humanReviewHref,
  humanReviewViewFromRecord,
  humanReviewViewFromSearchParams,
  writeHumanReviewView
} from "../src/shared/human-review-view.ts";
import {
  compareHumanReviewRows,
  humanReviewVisualScore
} from "../src/shared/human-review-sort.ts";
import {
  accountCanManageBilling,
  accountCanUpgrade,
  humanAccountIdentityOrFallback
} from "../src/shared/account-display.ts";
import { readFormDataWithLimit } from "../src/server/request-body.ts";
import { fakeQuery } from "./helpers/fake-query.mjs";
import { withProcessEnv } from "./helpers/process-env.mjs";

/**
 * @typedef {import("pg").QueryResultRow} QueryResultRow
 * @typedef {import("./helpers/fake-query.mjs").MockProductTransactionQuery} MockProductTransactionQuery
 */

/** @type {import("../src/server/authorization.ts").AuthorizedHumanAccountContext} */
const context = {
  surface: "human",
  accountId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
  role: "owner"
};
const inputItemId = "00000000-0000-4000-8000-000000000003";
const callerId = "00000000-0000-4000-8000-000000000005";
const outputResultId = "00000000-0000-4000-8000-000000000004";
const mutationId = "00000000-0000-4000-8000-000000000006";
const defaultHumanReviewView = humanReviewViewFromRecord(undefined);

function javascriptWhitespaceClass() {
  const codePoints = [];
  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint += 1) {
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
    if (/\s/u.test(String.fromCodePoint(codePoint))) {
      codePoints.push(`\\u${codePoint.toString(16).padStart(4, "0")}`);
    }
  }
  return codePoints.join("");
}

/** @param {string} sql */
function visibleTextWhitespaceClasses(sql) {
  return [...sql.matchAll(/'\[((?:\\u[0-9a-f]{4})+)\]\+'/g)].map(
    (match) => match[1]
  );
}

test("human review view parsing and links share canonical defaults", () => {
  assert.deepEqual(humanReviewViewFromRecord(undefined), {
    search: "",
    status: "pending",
    priorities: [],
    types: [],
    sorts: [{ key: "priority", direction: "asc" }],
    page: 1
  });

  const params = new URLSearchParams(
    "search=%20invoice%20&status=answered&sort=updated_at&page=3"
  );
  const parsed = humanReviewViewFromSearchParams(params);
  assert.deepEqual(parsed, {
    search: "invoice",
    status: "answered",
    priorities: [],
    types: [],
    sorts: [{ key: "updated_at", direction: "desc" }],
    page: 3
  });
  assert.deepEqual(
    parsed,
    humanReviewViewFromRecord({
      search: " invoice ",
      status: "answered",
      sort: "updated_at",
      page: "3"
    })
  );
  assert.equal(
    humanReviewHref(parsed, inputItemId),
    `/human?search=invoice&status=answered&order=updated_at%3Adesc&page=3&item=${inputItemId}`
  );
  assert.equal(
    humanReviewHref(parsed, inputItemId, "attach_signed_nda"),
    `/human?search=invoice&status=answered&order=updated_at%3Adesc&page=3&item=${inputItemId}&compose=attach_signed_nda`
  );

  const compound = humanReviewViewFromSearchParams(
    new URLSearchParams("sort=type&then=priority")
  );
  assert.deepEqual(compound, {
    search: "",
    status: "pending",
    priorities: [],
    types: [],
    sorts: [
      { key: "type", direction: "asc" },
      { key: "priority", direction: "asc" }
    ],
    page: 1
  });
  assert.equal(
    humanReviewHref(compound),
    "/human?order=type%3Aasc&order=priority%3Aasc"
  );
  assert.deepEqual(
    humanReviewViewFromRecord({ sort: "type", then: "type" }).sorts,
    [{ key: "type", direction: "asc" }],
    "a duplicate secondary key must collapse to the canonical no-op value"
  );

  const faceted = humanReviewViewFromSearchParams(
    new URLSearchParams(
      "priority=high&priority=urgent&priority=invalid&type=Release&type=Copy+review&type=Release&sort=type&dir=desc&then=priority&then_dir=desc"
    )
  );
  assert.deepEqual(faceted, {
    search: "",
    status: "pending",
    priorities: ["urgent", "high"],
    types: ["Copy review", "Release"],
    sorts: [
      { key: "type", direction: "desc" },
      { key: "priority", direction: "desc" }
    ],
    page: 1
  });
  const canonical = new URLSearchParams("fixture_design=1");
  writeHumanReviewView(canonical, faceted);
  assert.equal(
    canonical.toString(),
    "fixture_design=1&priority=urgent&priority=high&type=Copy+review&type=Release&order=type%3Adesc&order=priority%3Adesc"
  );
  assert.deepEqual(humanReviewViewFromSearchParams(canonical), faceted);
  const canonicalAgain = new URLSearchParams(canonical);
  writeHumanReviewView(
    canonicalAgain,
    humanReviewViewFromSearchParams(canonicalAgain)
  );
  assert.equal(canonicalAgain.toString(), canonical.toString());
  assert.deepEqual(humanReviewViewFromRecord({ type: "Retired type" }).types, [
    "Retired type"
  ]);
  assert.deepEqual(
    humanReviewViewFromRecord({ type: "  Padded source type  " }).types,
    ["  Padded source type  "],
    "type facets must preserve the exact stored display value"
  );

  const retained = new URLSearchParams("fixture_signup=1&status=all&page=7");
  writeHumanReviewView(retained, {
    ...defaultHumanReviewView
  });
  assert.equal(retained.toString(), "fixture_signup=1");
  assert.equal(
    humanReviewViewFromRecord({ status: "all" }).status,
    "pending",
    "the removed mixed-status view must resolve to the review queue"
  );

  for (const invalidPage of ["0", "-1", "1.5", "not-a-page"]) {
    assert.equal(
      humanReviewViewFromRecord({ page: invalidPage }).page,
      1,
      invalidPage
    );
  }
});

test("human review view round-trips every supported sort field and its default direction", () => {
  const cases =
    /** @type {Array<[import("../src/shared/human-review-view.ts").HumanReviewSort, import("../src/shared/human-review-view.ts").HumanReviewSortDirection]>} */ ([
      ["visual_score", "desc"],
      ["title", "asc"],
      ["caller", "asc"],
      ["card_time", "desc"],
      ["created_at", "desc"]
    ]);
  for (const [sort, expectedDirection] of cases) {
    const parsed = humanReviewViewFromSearchParams(
      new URLSearchParams(`sort=${sort}&then=priority`)
    );
    assert.equal(parsed.sorts[0].key, sort);
    assert.equal(parsed.sorts[0].direction, expectedDirection);
    const params = new URLSearchParams();
    writeHumanReviewView(params, parsed);
    assert.deepEqual(humanReviewViewFromSearchParams(params), parsed);
  }
});

test("human review view accepts every sort field in order and removes duplicates", () => {
  const params = new URLSearchParams();
  for (const order of [
    "type:asc",
    "priority:desc",
    "visual_score:desc",
    "title:asc",
    "caller:desc",
    "card_time:asc",
    "created_at:asc",
    "updated_at:desc",
    "type:desc",
    "invalid:asc"
  ])
    params.append("order", order);
  assert.deepEqual(humanReviewViewFromSearchParams(params).sorts, [
    { key: "type", direction: "asc" },
    { key: "priority", direction: "desc" },
    { key: "visual_score", direction: "desc" },
    { key: "title", direction: "asc" },
    { key: "caller", direction: "desc" },
    { key: "card_time", direction: "asc" },
    { key: "created_at", direction: "asc" },
    { key: "updated_at", direction: "desc" }
  ]);
});

test("fixture resolved items leave pending and appear as answered history", () => {
  /** @type {import("../src/shared/human-review-view.ts").HumanReviewView} */
  const pendingView = {
    ...defaultHumanReviewView
  };
  const target = browserFixtureReviewPage(pendingView).rows[0];
  assert.ok(target);
  const resolvedItems = {
    [target.inputItemId]: {
      actionDisplay: "Approve",
      callerId: target.caller.callerId,
      answeredAt: "2026-08-19T01:00:00.000Z"
    }
  };

  const pending = browserFixtureReviewPage(pendingView, { resolvedItems });
  assert.equal(
    pending.rows.some((row) => row.inputItemId === target.inputItemId),
    false
  );

  const answered = browserFixtureReviewPage(
    { ...pendingView, status: "answered" },
    { resolvedItems }
  );
  const historyRow = answered.rows.find(
    (row) => row.inputItemId === target.inputItemId
  );
  assert.ok(historyRow);
  assert.equal(historyRow.status, "answered");
  assert.equal(historyRow.output?.actionDisplay, "Approve");
});

function fixtureWithCookies() {
  /** @type {Map<string, string>} */
  const jar = new Map();
  const cookies = {
    /** @param {string} name */
    get: (name) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    /** @param {string} name @param {string} value */
    set: (name, value) => void jar.set(name, value)
  };
  return /** @type {typeof import("../src/server/human-review-fixture-state.ts")} */ (
    loadModuleForTest("src/server/human-review-fixture-state.ts", {
      stubs: {
        "./api-errors.ts": apiErrors,
        "./human-review-fixture.ts": humanReviewFixture,
        "next/headers": { cookies: async () => cookies }
      }
    })
  );
}

/** @param {import("node:test").TestContext} t */
function useCoverageFixture(t) {
  // Only the coverage dataset starts with answered items.
  const dataset = process.env.AGENT_OUTBOX_BROWSER_COVERAGE_FIXTURE;
  process.env.AGENT_OUTBOX_BROWSER_COVERAGE_FIXTURE = "1";
  t.after(() => {
    if (dataset === undefined) {
      delete process.env.AGENT_OUTBOX_BROWSER_COVERAGE_FIXTURE;
    } else {
      process.env.AGENT_OUTBOX_BROWSER_COVERAGE_FIXTURE = dataset;
    }
  });
}

test("a full fixture cookie preserves answers and retries and allows undo of a saved answer", async (t) => {
  useCoverageFixture(t);
  const seeded = browserFixtureReviewPage({
    ...defaultHumanReviewView,
    status: "answered"
  }).rows.find((row) => row.output?.undoEligible);
  assert.ok(seeded?.output);
  const fixture = fixtureWithCookies();
  // Leave about 100 encoded bytes, less than a new undo record.
  const requests = browserFixtureReviewPage(defaultHumanReviewView)
    .rows.slice(0, 4)
    .map((row, index) => ({
      inputItemId: row.inputItemId,
      callerId: row.caller.callerId,
      expectedRevision: row.currentRevision,
      actionDisplay: "界".repeat(93),
      mutationId: `00000000-0000-4000-8000-0000000000c${index}`
    }));
  for (const request of requests.slice(0, 3)) {
    assert.ok((await fixture.answerFixtureItem(request)).ok);
  }
  const saved = await fixture.readFixtureResolvedItems();
  assert.equal(Object.keys(saved).length, 3);
  const version = await fixture.readFixtureAsOf();
  const first = requests[0];
  const outputResultId = fixtureResolvedOutputResultId(
    first.inputItemId,
    first.expectedRevision
  );
  const seededUndo = {
    inputItemId: seeded.inputItemId,
    callerId: seeded.caller.callerId,
    outputResultId: seeded.output.outputResultId
  };
  for (const result of [
    await fixture.answerFixtureItem(requests[3]),
    await fixture.undoFixtureAnswer(seededUndo)
  ]) {
    assert.ok(!result.ok);
    assert.equal(result.code, "fixture_cookie_full");
  }
  assert.deepEqual(await fixture.readFixtureResolvedItems(), saved);
  assert.equal(await fixture.readFixtureAsOf(), version);
  const replay = await fixture.answerFixtureItem({
    ...first,
    expectedRevision: 999
  });
  assert.ok(replay.ok);
  assert.equal(replay.outputResultId, outputResultId);

  const undo = { ...first, outputResultId };
  assert.ok((await fixture.undoFixtureAnswer(undo)).ok);
  const restored = await fixture.readFixtureResolvedItems();
  assert.equal(
    restored[first.inputItemId].currentRevision,
    first.expectedRevision + 1
  );
  assert.ok((await fixture.undoFixtureAnswer(undo)).ok);
  // Undoing a saved answer freed space for the previously rejected undo.
  assert.ok((await fixture.undoFixtureAnswer(seededUndo)).ok);
});

test("fixture answers and undos reject like the database and recognize a repeat", async () => {
  const fixtureState = fixtureWithCookies();
  /** @param {{ ok: boolean, code?: string }} result */
  const outcome = (result) => (result.ok ? "ok" : result.code);
  const [item, other] = browserFixtureReviewPage(defaultHumanReviewView).rows;
  const firstRequest = "00000000-0000-4000-8000-0000000000c1";
  const secondRequest = "00000000-0000-4000-8000-0000000000c2";
  /** @param {Partial<Parameters<typeof fixtureState.answerFixtureItem>[0]>} [changes] */
  const answer = (changes) =>
    fixtureState.answerFixtureItem({
      inputItemId: item.inputItemId,
      callerId: item.caller.callerId,
      actionDisplay: "Approve",
      expectedRevision: item.currentRevision,
      mutationId: firstRequest,
      ...changes
    });

  assert.equal(outcome(await answer({ callerId: secondRequest })), "not_found");
  assert.equal(
    outcome(await answer({ expectedRevision: item.currentRevision + 1 })),
    "stale_input_revision"
  );
  /** @param {Awaited<ReturnType<typeof answer>>} result */
  const reported = (result) =>
    result.ok ? result.outputResultId : result.code;
  const answeredOutput = fixtureResolvedOutputResultId(
    item.inputItemId,
    item.currentRevision
  );
  assert.equal(reported(await answer()), answeredOutput);
  // The same request again reports its answer, whatever revision it names:
  // the output of the revision that was answered. Another request is told
  // the item is no longer pending.
  assert.equal(reported(await answer()), answeredOutput);
  assert.equal(
    reported(await answer({ expectedRevision: item.currentRevision + 1 })),
    answeredOutput
  );
  assert.equal(
    outcome(await answer({ mutationId: secondRequest })),
    "input_not_pending"
  );
  assert.equal(
    outcome(
      await answer({
        inputItemId: other.inputItemId,
        callerId: other.caller.callerId,
        expectedRevision: other.currentRevision,
        mutationId: secondRequest
      })
    ),
    "ok"
  );

  /** @param {Partial<Parameters<typeof fixtureState.undoFixtureAnswer>[0]>} [changes] */
  const undo = (changes) =>
    fixtureState.undoFixtureAnswer({
      inputItemId: item.inputItemId,
      callerId: item.caller.callerId,
      outputResultId: fixtureResolvedOutputResultId(
        item.inputItemId,
        item.currentRevision
      ),
      ...changes
    });
  assert.equal(
    outcome(await undo({ outputResultId: secondRequest })),
    "not_found"
  );
  assert.equal(outcome(await undo({ callerId: secondRequest })), "not_found");
  assert.equal(outcome(await undo()), "ok");
  // The undo again reports that it is done, but only for the output it removed.
  assert.equal(outcome(await undo()), "ok");
  assert.equal(
    outcome(await undo({ outputResultId: secondRequest })),
    "not_found"
  );
  // A late repeat of the undone answer is refused: the undo moved the revision.
  assert.equal(outcome(await answer()), "stale_input_revision");
});

test("an undone answer of an originally answered fixture item can be answered again", (t) => {
  useCoverageFixture(t);
  /** @type {import("../src/shared/human-review-view.ts").HumanReviewView} */
  const historyView = { ...defaultHumanReviewView, status: "answered" };
  const target = browserFixtureReviewPage(historyView).rows[0];
  assert.ok(target);
  const answered = browserFixtureReviewDetail(target.inputItemId);
  assert.ok(answered?.output && answered.actions.length > 0);
  assert.equal(
    answered.actions.some((action) => action.answerable),
    false
  );

  const restored = browserFixtureReviewDetail(target.inputItemId, {
    resolvedItems: {
      [target.inputItemId]: {
        callerId: target.caller.callerId,
        undoneOutputResultId: answered.output.outputResultId,
        currentRevision: target.currentRevision + 1,
        undone: true
      }
    }
  });
  assert.ok(restored);
  assert.deepEqual(
    [restored.status, restored.output, restored.currentRevision],
    ["pending", null, target.currentRevision + 1]
  );
  assert.equal(
    restored.actions.every((action) => action.answerable),
    true
  );
});

test("fixture resolved marker leaves pending and appears as answered history", () => {
  /** @type {import("../src/shared/human-review-view.ts").HumanReviewView} */
  const pendingView = {
    ...defaultHumanReviewView
  };
  const target = browserFixtureReviewPage(pendingView).rows[0];
  assert.ok(target);

  const options = { resolvedItemId: target.inputItemId };
  const pending = browserFixtureReviewPage(pendingView, options);
  assert.equal(
    pending.rows.some((row) => row.inputItemId === target.inputItemId),
    false
  );

  const answered = browserFixtureReviewPage(
    { ...pendingView, status: "answered" },
    options
  );
  const historyRow = answered.rows.find(
    (row) => row.inputItemId === target.inputItemId
  );
  assert.ok(historyRow);
  assert.equal(historyRow.status, "answered");
});

test("account banner distinguishes hosted billing actions", () => {
  assert.equal(
    accountCanManageBilling({
      tier: "self_hosted",
      billing_status: "not_applicable"
    }),
    false
  );
  assert.equal(
    accountCanManageBilling({
      tier: "hosted_free",
      billing_status: "not_applicable"
    }),
    false
  );
  assert.equal(
    accountCanManageBilling({ tier: "hosted_paid", billing_status: "active" }),
    true
  );
  assert.equal(accountCanUpgrade({ tier: "hosted_free" }), true);
  assert.equal(accountCanUpgrade({ tier: "hosted_paid" }), false);
});

test("account identity keeps workspace fallback when Clerk profile is missing", () => {
  assert.deepEqual(
    humanAccountIdentityOrFallback(
      {
        name: "Alex Morgan",
        emailAddress: "alex@example.com",
        signInMethods: ["GitHub"]
      },
      "Demo workspace"
    ),
    {
      name: "Alex Morgan",
      emailAddress: "alex@example.com",
      signInMethods: ["GitHub"]
    }
  );
  assert.deepEqual(humanAccountIdentityOrFallback(null, "Demo workspace"), {
    name: "Demo workspace",
    emailAddress: null,
    signInMethods: []
  });
  assert.deepEqual(humanAccountIdentityOrFallback(null, null), {
    name: null,
    emailAddress: null,
    signInMethods: []
  });
});

/** @param {string[]} values */
function sortedSet(values) {
  return [...new Set(values)].sort();
}

/**
 * @param {import("../src/server/human-answer.ts").JsonValue} value
 * @returns {Record<string, import("../src/server/human-answer.ts").JsonValue>}
 */
function jsonObject(value) {
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
  return value;
}

/** @param {import("../src/server/human-review.ts").HumanReviewListRow["cardVisual"]} visual */
function pillVisualIcons(visual) {
  if (visual?.kind !== "pill") return [];
  const icon = jsonObject(visual.payload).icon;
  return typeof icon === "string" ? [icon] : [];
}

/** @param {import("../src/server/human-review.ts").HumanReviewListRow["cardVisual"]} visual */
function numericVisualPercents(visual) {
  if (visual?.kind !== "numeric_bar" && visual?.kind !== "progress_ring") {
    return [];
  }
  const payload = jsonObject(visual.payload);
  const value = payload.value;
  const min = payload.min_value;
  const max = payload.max_value;
  if (
    typeof value !== "number" ||
    typeof min !== "number" ||
    typeof max !== "number"
  ) {
    return [];
  }
  return [((value - min) / (max - min)) * 100];
}

test("design review fixture preserves the exported mock rows and controls", () => {
  const details = browserFixtureDesignReviewDetails();

  assert.deepEqual(
    details.map((detail) => detail.titleHtml),
    [
      "Re: Order 1042 delivery date and support coverage",
      "Review the homepage headline",
      "Choose a release environment",
      "Choose checks to rerun",
      "Set the invoice due date",
      "Schedule the autumn campaign",
      "Attach the signed vendor NDA"
    ]
  );
  assert.deepEqual(
    details.map((detail) => detail.actions.map((action) => action.display)),
    [
      ["Approve to send", "Reject"],
      ["Request changes", "Approve copy"],
      ["Choose environment", "Hold release", "Cancel release"],
      ["Select checks", "Rerun all", "Cancel rerun"],
      ["Set due date", "Use Net 30", "Hold invoice"],
      ["Schedule launch", "Launch now", "Cancel campaign"],
      ["Upload signed PDF", "Request new signature", "Cancel onboarding"]
    ]
  );
  assert.deepEqual(
    details.map((detail) => detail.linkButtons.map((link) => link.display)),
    [
      ["Open conversation", "View customer record"],
      [],
      ["View build"],
      [],
      [],
      [],
      ["View unsigned NDA"]
    ]
  );
  assert.ok(details[0].cardVisual);
  assert.equal(jsonObject(details[0].cardVisual.payload).display, "92");
  assert.equal(jsonObject(details[0].cardVisual.payload).unit, "%");
});

test("browser fixture storyboards cover every declared review renderer option and product use case", () => {
  const details = browserFixtureStoryboardDetails();
  const scenarios = browserFixtureStoryboardScenarios();
  assert.equal(details.length, 10);
  assert.deepEqual(
    scenarios.map((scenario) => scenario.inputItemId),
    details.map((detail) => detail.inputItemId)
  );
  assert.equal(
    new Set(scenarios.map((scenario) => scenario.callerItemId)).size,
    10
  );

  assert.deepEqual(sortedSet(details.map((detail) => detail.priority)), [
    "high",
    "low",
    "normal",
    "urgent"
  ]);
  assert.deepEqual(sortedSet(details.map((detail) => detail.status)), [
    "answered",
    "pending"
  ]);
  assert.deepEqual(
    sortedSet(
      details.flatMap((detail) =>
        detail.actions.map((action) => action.popupKind)
      )
    ),
    [
      "date_picker",
      "file_upload",
      "free_text",
      "multi_select",
      "none",
      "single_select"
    ]
  );
  assert.deepEqual(
    sortedSet(
      details.flatMap((detail) =>
        detail.actions
          .filter((action) => action.popupKind === "date_picker")
          .map((action) => jsonObject(action.popupPayload).mode)
          .filter((mode) => typeof mode === "string")
      )
    ),
    ["date", "datetime"]
  );
  assert.deepEqual(
    sortedSet(
      details
        .map((detail) => detail.cardVisual?.kind)
        .filter((kind) => kind !== undefined)
    ),
    ["numeric_bar", "pill", "progress_ring"]
  );
  assert.ok(details.some((detail) => detail.cardVisual === null));

  const numericVisuals = details.flatMap((detail) =>
    detail.cardVisual?.kind === "numeric_bar" ||
    detail.cardVisual?.kind === "progress_ring"
      ? [jsonObject(detail.cardVisual.payload)]
      : []
  );
  assert.ok(numericVisuals.some((payload) => typeof payload.unit === "string"));
  assert.ok(numericVisuals.some((payload) => payload.unit == null));

  const progressColors = details.flatMap((detail) =>
    detail.cardVisual?.kind === "progress_ring"
      ? [jsonObject(detail.cardVisual.payload).color]
      : []
  );
  assert.ok(progressColors.some((color) => color == null));
  assert.ok(
    details.some(
      (detail) =>
        detail.cardVisual?.kind === "progress_ring" &&
        detail.cardVisual.payload.unit === "checks"
    )
  );
  assert.ok(
    progressColors.some(
      (color) => typeof color === "string" && isSupportedColor(color)
    )
  );
  assert.ok(
    progressColors.every(
      (color) =>
        color == null || (typeof color === "string" && isSupportedColor(color))
    )
  );

  const pillIcons = details.flatMap((detail) =>
    detail.cardVisual?.kind === "pill"
      ? [jsonObject(detail.cardVisual.payload).icon]
      : []
  );
  assert.ok(pillIcons.some((icon) => typeof icon === "string"));
  assert.ok(pillIcons.some((icon) => icon == null));

  const freeTextPayloads = details.flatMap((detail) =>
    detail.actions
      .filter((action) => action.popupKind === "free_text")
      .map((action) => jsonObject(action.popupPayload))
  );
  assert.ok(freeTextPayloads.some((payload) => payload.multiline === true));
  assert.ok(freeTextPayloads.some((payload) => payload.multiline === false));
  assert.ok(
    freeTextPayloads.some(
      (payload) => typeof payload.default_value === "string"
    )
  );
  assert.ok(freeTextPayloads.some((payload) => payload.default_value == null));

  const datePayloads = details.flatMap((detail) =>
    detail.actions
      .filter((action) => action.popupKind === "date_picker")
      .map((action) => jsonObject(action.popupPayload))
  );
  for (const optionalDateField of [
    "placeholder",
    "display_timezone",
    "min_value",
    "max_value"
  ]) {
    assert.ok(
      datePayloads.some((payload) => payload[optionalDateField] == null),
      `${optionalDateField} null variation`
    );
    assert.ok(
      datePayloads.some(
        (payload) => typeof payload[optionalDateField] === "string"
      ),
      `${optionalDateField} string variation`
    );
  }
  const civilDatePayloads = datePayloads.filter(
    (payload) => payload.mode === "date"
  );
  assert.ok(
    civilDatePayloads.some((payload) => payload.display_timezone == null),
    "date mode null timezone"
  );
  assert.ok(
    civilDatePayloads.some(
      (payload) => payload.display_timezone === "America/New_York"
    ),
    "date mode configured timezone"
  );

  const filePayloads = details.flatMap((detail) =>
    detail.actions
      .filter((action) => action.popupKind === "file_upload")
      .map((action) => jsonObject(action.popupPayload))
  );
  assert.ok(
    filePayloads.some((payload) => Array.isArray(payload.accept_mime_types))
  );
  assert.ok(filePayloads.some((payload) => payload.accept_mime_types == null));

  const optionIcons = details.flatMap((detail) =>
    detail.actions.flatMap((action) =>
      action.options.map((option) => option.icon)
    )
  );
  assert.ok(optionIcons.some((icon) => typeof icon === "string"));
  assert.ok(optionIcons.some((icon) => icon === null));

  const usedIcons = sortedSet(
    details.flatMap((detail) => [
      detail.rowType.icon,
      ...detail.actions.flatMap((action) => [
        action.icon,
        ...action.options
          .map((option) => option.icon)
          .filter((icon) => typeof icon === "string")
      ]),
      ...detail.bulkActions.map((action) => action.icon),
      ...detail.linkButtons.map((link) => link.icon),
      ...pillVisualIcons(detail.cardVisual)
    ])
  );
  /** @type {Set<string>} */
  const supportedIconNames = new Set(SUPPORTED_LUCIDE_ICON_NAMES);
  assert.deepEqual(
    usedIcons.filter((icon) => supportedIconNames.has(icon)),
    [...SUPPORTED_LUCIDE_ICON_NAMES].sort()
  );
  assert.ok(usedIcons.every((icon) => supportedIconNames.has(icon)));

  const primaryActionCounts = details.map(
    (detail) => detail.bulkActions.filter((action) => !action.overflow).length
  );
  assert.ok(primaryActionCounts.some((count) => count === 1));
  assert.ok(primaryActionCounts.some((count) => count === 2));
  assert.ok(primaryActionCounts.some((count) => count > 2));
  assert.ok(details.some((detail) => detail.linkButtons.length === 0));
  assert.ok(details.some((detail) => detail.linkButtons.length === 1));
  assert.ok(details.some((detail) => detail.linkButtons.length > 1));
  assert.ok(details.some((detail) => detail.detailsHtml === null));
  assert.ok(details.some((detail) => detail.detailsHtml !== null));
  assert.ok(details.some((detail) => detail.cornerHtml === null));
  assert.ok(details.some((detail) => detail.cornerHtml !== null));
  assert.ok(details.some((detail) => detail.skipDisabled));
  assert.ok(details.some((detail) => !detail.skipDisabled));
  assert.ok(
    details.some((detail) => detail.actions.some((action) => action.overflow))
  );
  assert.ok(
    details.some((detail) =>
      detail.actions.some(
        (action) => action.tone === "success" && action.style === "solid"
      )
    )
  );
  assert.ok(
    details.some((detail) =>
      detail.actions.some((action) => !action.answerable)
    )
  );
  assert.ok(details.some((detail) => detail.rowAccentColor === null));
  assert.ok(
    details.some(
      (detail) =>
        detail.rowAccentColor !== null &&
        isSupportedColor(detail.rowAccentColor)
    )
  );
  assert.ok(
    details.every(
      (detail) =>
        detail.rowAccentColor === null ||
        isSupportedColor(detail.rowAccentColor)
    )
  );

  const outputs = details.flatMap((detail) =>
    detail.output ? [detail.output] : []
  );
  assert.ok(
    outputs.some((output) => output.undoEligible && !output.firstReadAt)
  );
  assert.ok(
    outputs.some((output) => !output.undoEligible && output.firstReadAt)
  );

  const numericPercents = details.flatMap((detail) =>
    numericVisualPercents(detail.cardVisual)
  );
  assert.ok(numericPercents.some((percent) => percent < 50));
  assert.ok(numericPercents.some((percent) => percent >= 50 && percent < 75));
  assert.ok(numericPercents.some((percent) => percent >= 75));

  const useCases = scenarios.map((scenario) => scenario.useCase).join("\n");
  for (const requiredUseCase of [
    /Email draft approval/,
    /Email archive labeling/,
    /LinkedIn connection request approval/,
    /X post draft approval/,
    /Financial categorization/,
    /ambiguity/,
    /failed automated check/,
    /SMS reply/
  ]) {
    assert.match(useCases, requiredUseCase);
  }
});

test("human review list statement scopes rows by account and supports focused filters", () => {
  const statement = humanReviewListStatement(context, {
    status: "pending",
    search: "Acme",
    priorities: ["urgent", "high"],
    types: ["Release", "Copy review"],
    sorts: [{ key: "priority", direction: "asc" }]
  });

  assert.deepEqual(statement.values, [
    context.accountId,
    "pending",
    "%Acme%",
    "urgent",
    "high",
    "Release",
    "Copy review",
    101,
    0
  ]);
  assert.match(statement.sql, /from public\.agent_outbox_input_items i/);
  assert.match(statement.sql, /join public\.agent_outbox_callers c/);
  assert.match(
    statement.sql,
    /left join public\.agent_outbox_output_results o/
  );
  assert.match(statement.sql, /left join lateral/);
  assert.match(statement.sql, /'popupKind', action\.popup_kind/);
  assert.match(statement.sql, /'overflow', action\.overflow/);
  assert.match(
    statement.sql,
    /from public\.agent_outbox_input_link_buttons link/
  );
  assert.match(statement.sql, /where i\.account_id = \$1/);
  assert.match(statement.sql, /i\.status = \$2/);
  assert.match(
    statement.sql,
    /regexp_replace\(i\.title_html, '<\[\^>\]\*>', ' ', 'g'\),\s+'\[[^\]]+\]\+',\s+' ',\s+'g'\s+\)\)\) ilike \$3/
  );
  assert.deepEqual(visibleTextWhitespaceClasses(statement.sql), [
    javascriptWhitespaceClass(),
    javascriptWhitespaceClass(),
    javascriptWhitespaceClass()
  ]);
  assert.doesNotMatch(statement.sql, /\[\[:space:\]\]/);
  assert.match(statement.sql, /or i\.caller_item_id ilike \$3/);
  assert.match(statement.sql, /or i\.row_type_display ilike \$3/);
  assert.match(statement.sql, /i\.priority in \(\$4, \$5\)/);
  assert.match(statement.sql, /i\.row_type_display in \(\$6, \$7\)/);
  assert.ok(
    statement.sql.indexOf("i.priority in") <
      statement.sql.lastIndexOf("order by")
  );
  assert.match(statement.sql, /case i\.priority/);
});

test("human review type options stay status scoped and ignore active facets", () => {
  const statement = humanReviewTypeOptionsStatement(context, "answered");
  assert.deepEqual(statement.values, [context.accountId, "answered"]);
  assert.match(statement.sql, /select i\.row_type_display/);
  assert.doesNotMatch(statement.sql, /select\s+distinct/i);
  assert.match(statement.sql, /where i\.account_id = \$1/);
  assert.match(statement.sql, /i\.status = \$2/);
  assert.match(statement.sql, /group by i\.row_type_display/);
  assert.match(statement.sql, /order by\s+translate\(\s*i\.row_type_display/);
  assert.doesNotMatch(statement.sql, /limit|offset/i);
});

test("human review list statement composes type and priority before recency", () => {
  const statement = humanReviewListStatement(context, {
    status: "pending",
    sorts: [
      { key: "type", direction: "asc" },
      { key: "priority", direction: "asc" }
    ]
  });
  const typeIndex = statement.sql.indexOf(
    "translate(\n          i.row_type_display"
  );
  const priorityIndex = statement.sql.indexOf("case i.priority");
  const recentIndex = statement.sql.indexOf("i.updated_at desc");
  const stableIndex = statement.sql.indexOf("i.input_item_id", recentIndex);
  assert.ok(typeIndex > 0);
  assert.ok(priorityIndex > typeIndex);
  assert.ok(recentIndex > priorityIndex);
  assert.ok(stableIndex > recentIndex);
});

test("human review list statement supports canonical text, date, and null-last visual sorts", () => {
  const visual = humanReviewListStatement(context, {
    sorts: [{ key: "visual_score", direction: "desc" }]
  });
  assert.match(
    visual.sql,
    /i\.card_visual_kind in \('numeric_bar', 'progress_ring'\)/
  );
  assert.match(
    visual.sql,
    /jsonb_typeof\(i\.card_visual_payload -> 'value'\) = 'number'/
  );
  assert.match(visual.sql, /end\) desc nulls last/);

  const titleAndCaller = humanReviewListStatement(context, {
    sorts: [
      { key: "title", direction: "asc" },
      { key: "caller", direction: "asc" }
    ]
  });
  assert.match(titleAndCaller.sql, /regexp_replace\(i\.title_html/);
  assert.deepEqual(
    [...new Set(visibleTextWhitespaceClasses(titleAndCaller.sql))],
    [javascriptWhitespaceClass()]
  );
  assert.doesNotMatch(titleAndCaller.sql, /\[\[:space:\]\]/);
  assert.match(
    titleAndCaller.sql,
    /coalesce\(i\.title_text, btrim\(regexp_replace/
  );
  assert.match(titleAndCaller.sql, /translate\([\s\S]*c\.display_name/);

  const created = humanReviewListStatement(context, {
    sorts: [{ key: "created_at", direction: "desc" }]
  });
  assert.match(created.sql, /order by\s+i\.created_at desc/);
});

test("human review row comparator applies secondary priority and stable recency", () => {
  const template = browserFixtureReviewPage({
    ...defaultHumanReviewView
  }).rows[0];
  assert.ok(template);
  const low =
    /** @type {import("../src/server/human-review.ts").HumanReviewListRow} */ ({
      ...template,
      inputItemId: "00000000-0000-4000-8000-000000000001",
      rowType: { ...template.rowType, display: "Émail" },
      priority: "low",
      updatedAt: "2026-06-30T12:00:00.000Z"
    });
  const urgent =
    /** @type {import("../src/server/human-review.ts").HumanReviewListRow} */ ({
      ...template,
      inputItemId: "00000000-0000-4000-8000-000000000002",
      rowType: { ...template.rowType, display: "Émail" },
      priority: "urgent",
      updatedAt: "2026-06-30T12:00:00.000Z"
    });
  assert.ok(
    compareHumanReviewRows(low, urgent, {
      sorts: [
        { key: "type", direction: "asc" },
        { key: "priority", direction: "asc" }
      ]
    }) > 0,
    "priority must order rows whose primary type key is equal"
  );
  assert.ok(
    compareHumanReviewRows(low, urgent, {
      sorts: [
        { key: "updated_at", direction: "desc" },
        { key: "priority", direction: "asc" }
      ]
    }) > 0,
    "priority must break equal recency values"
  );

  const newerLow = { ...low, updatedAt: "2026-07-01T12:00:00.000Z" };
  assert.ok(
    compareHumanReviewRows(newerLow, urgent, {
      sorts: [
        { key: "updated_at", direction: "desc" },
        { key: "priority", direction: "asc" }
      ]
    }) < 0,
    "the primary recency key must win before secondary priority"
  );
});

test("visual score normalizes numeric visuals and keeps missing values last in both directions", () => {
  const template = browserFixtureReviewPage(defaultHumanReviewView).rows[0];
  assert.ok(template);
  const score = (
    /** @type {string} */ id,
    /** @type {import("../src/server/human-review.ts").HumanReviewListRow["cardVisual"]} */ cardVisual
  ) =>
    /** @type {import("../src/server/human-review.ts").HumanReviewListRow} */ ({
      ...template,
      inputItemId: id,
      cardVisual
    });
  const high = score("high", {
    kind: "numeric_bar",
    payload: {
      label: "Readiness",
      value: 9,
      display: "9",
      unit: null,
      min_value: 0,
      max_value: 10
    }
  });
  const low = score("low", {
    kind: "progress_ring",
    payload: {
      label: "Confidence",
      value: 20,
      display: "20",
      unit: "%",
      min_value: 0,
      max_value: 100,
      color: null
    }
  });
  const none = score("none", null);
  const invalid = score("invalid", {
    kind: "numeric_bar",
    payload: {
      label: "Invalid",
      value: 5,
      display: "5",
      unit: null,
      min_value: 10,
      max_value: 10
    }
  });
  assert.equal(humanReviewVisualScore(high), 90);
  assert.equal(humanReviewVisualScore(invalid), null);

  for (const direction of /** @type {const} */ (["asc", "desc"])) {
    const rows = [none, high, invalid, low].sort((left, right) =>
      compareHumanReviewRows(left, right, {
        sorts: [{ key: "visual_score", direction }]
      })
    );
    assert.deepEqual(
      rows
        .slice(-2)
        .map((row) => row.inputItemId)
        .sort(),
      ["invalid", "none"],
      `null scores must stay last for ${direction}`
    );
    assert.deepEqual(
      rows.slice(0, 2).map((row) => row.inputItemId),
      direction === "asc" ? ["low", "high"] : ["high", "low"]
    );
  }
});

test("title sorting compares visible text rather than markup", () => {
  const template = browserFixtureReviewPage(defaultHumanReviewView).rows[0];
  assert.ok(template);
  const alpha = {
    ...template,
    inputItemId: "alpha",
    titleHtml: "<b>Alpha</b>"
  };
  const beta = { ...template, inputItemId: "beta", titleHtml: "Beta" };
  assert.ok(
    compareHumanReviewRows(alpha, beta, {
      sorts: [{ key: "title", direction: "asc" }]
    }) < 0
  );
});

test("browser fixture search collapses the same visible text as production", () => {
  const collapsed = browserFixtureReviewPage(
    {
      ...defaultHumanReviewView,
      search: "Send: “Your"
    },
    { includePaginationRows: true }
  );
  assert.ok(
    collapsed.rows.some((row) => row.callerItemId === "fixture-page-005"),
    "the space inserted for </strong> must collapse before matching"
  );

  const uncollapsed = browserFixtureReviewPage(
    {
      ...defaultHumanReviewView,
      search: "Send:  “Your"
    },
    { includePaginationRows: true }
  );
  assert.equal(
    uncollapsed.rows.some((row) => row.callerItemId === "fixture-page-005"),
    false,
    "the search term itself is not whitespace-collapsed"
  );
});

test("browser fixture search matches a direct term as given while parsed views trim it", () => {
  const padded = "  fixture-page-005  ";
  const direct = browserFixtureReviewPage(
    { ...defaultHumanReviewView, search: padded },
    { includePaginationRows: true }
  );
  assert.deepEqual(direct.rows, []);
  const blank = browserFixtureReviewPage(
    { ...defaultHumanReviewView, search: "   " },
    { includePaginationRows: true }
  );
  assert.deepEqual(blank.rows, []);

  const parsed = browserFixtureReviewPage(
    humanReviewViewFromRecord({ search: padded }),
    { includePaginationRows: true }
  );
  assert.deepEqual(
    parsed.rows.map((row) => row.callerItemId),
    ["fixture-page-005"]
  );
});

test("browser fixture applies compound type then priority ordering", () => {
  const rows = browserFixtureReviewPage({
    ...defaultHumanReviewView,
    sorts: [
      { key: "type", direction: "asc" },
      { key: "priority", direction: "asc" }
    ]
  }).rows;
  assert.deepEqual(
    rows.slice(0, 3).map((row) => [row.rowType.display, row.priority]),
    [
      ["Campaign", "high"],
      ["CI task", "low"],
      ["Copy review", "high"]
    ]
  );
});

test("browser fixture applies structured facets before sorting and pagination", () => {
  const rows = browserFixtureReviewPage({
    ...defaultHumanReviewView,
    priorities: ["high"],
    types: ["Campaign", "Copy review"],
    sorts: [{ key: "type", direction: "desc" }]
  }).rows;
  assert.deepEqual(
    rows.map((row) => [row.rowType.display, row.priority]),
    [
      ["Copy review", "high"],
      ["Campaign", "high"]
    ]
  );
});

test("human review page trims its private sentinel and reports another page", async () => {
  const databaseRows = Array.from({ length: 101 }, (_, index) =>
    reviewRow({
      input_item_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    })
  );
  const query = fakeQuery([databaseRows, [{ total_count: "240" }]]);

  const page = await humanReviewPageInTransaction(query, context, {
    status: "pending",
    offset: 100
  });

  assert.equal(page.rows.length, 100);
  assert.equal(page.hasNext, true);
  assert.equal(page.totalCount, 240);
  const call = query.calls[0];
  assert.ok(call);
  assert.ok(call.values);
  assert.deepEqual(call.values.slice(-2), [101, 100]);
  assert.match(call.sql, /order by\s+i\.updated_at desc,\s+i\.input_item_id/);
  assert.match(call.sql, /limit \$3\s+offset \$4/);
});

test("human review totals remain available on empty pages and fail loudly when unavailable", async () => {
  const query = fakeQuery([[], [{ total_count: "12" }]]);
  const page = await humanReviewPageInTransaction(query, context, {
    status: "pending",
    offset: 200,
    search: "literal%_!",
    priorities: ["high"],
    types: ["Email"]
  });
  assert.deepEqual(page, { rows: [], hasNext: false, totalCount: 12 });
  const count = query.calls[1];
  assert.deepEqual(count.values, [
    context.accountId,
    "pending",
    "%literal!%!_!!%",
    "high",
    "Email"
  ]);
  assert.doesNotMatch(count.sql, /limit|offset/i);
  assert.match(count.sql, /i\.account_id = \$1/);
  assert.match(count.sql, /i\.status = \$2/);
  assert.match(count.sql, /i\.priority in \(\$4\)/);
  assert.match(count.sql, /i\.row_type_display in \(\$5\)/);
  await assert.rejects(
    humanReviewPageInTransaction(fakeQuery([[], []]), context),
    /count is unavailable or invalid/
  );
});

test("human review runtime canary executes the production queue query in an isolated human context", async () => {
  /** @type {import("../src/server/database.ts").ProductTransactionContext[]} */
  const transactionContexts = [];
  const query = fakeQuery([[], [{ total_count: "0" }]]);
  await runHumanReviewQueryCanary(
    "postgresql://app-role",
    "req-human-review-canary",
    {
      async runTransaction(connectionString, context, callback) {
        assert.equal(connectionString, "postgresql://app-role");
        transactionContexts.push(context);
        return callback(query);
      }
    }
  );

  const transactionContext = transactionContexts[0];
  const statement = query.calls[0];
  assert.ok(transactionContext);
  assert.ok(statement);
  assert.equal(transactionContext.requestId, "req-human-review-canary");
  assert.equal(transactionContext?.authSurface, "human");
  assert.equal(transactionContext?.accountId, statement?.values?.[0]);
  assert.match(transactionContext?.userId ?? "", /^[0-9a-f-]+$/);
  assert.match(statement?.sql ?? "", /action\.action_tone/);
  assert.match(statement?.sql ?? "", /action\.action_style/);
});

test("human review search treats LIKE metacharacters as literal text", () => {
  const statement = humanReviewListStatement(context, {
    search: "50%_off!"
  });

  assert.deepEqual(statement.values, [
    context.accountId,
    "%50!%!_off!!%",
    101,
    0
  ]);
  assert.equal(statement.sql.match(/ilike \$2 escape '!'/g)?.length, 6);
});

test("human review list shapes caller affordances and output read state", async () => {
  const query = fakeQuery([
    [
      reviewRow({
        status: "answered",
        answered_at: "2026-07-01T12:00:00.000Z",
        output_result_id: "00000000-0000-4000-8000-000000000004",
        output_action_value: "approve",
        output_action_display: "Approve",
        output_answered_at: "2026-07-01T12:00:00.000Z",
        output_first_read_at: null,
        output_read_count: 0
      })
    ],
    [{ total_count: "1" }]
  ]);

  const { rows } = await humanReviewPageInTransaction(query, context, {
    status: "all"
  });

  assert.deepEqual(rows, [
    {
      inputItemId,
      callerItemId: "caller-item-1",
      status: "answered",
      priority: "high",
      currentRevision: 2,
      rowType: { display: "Email Draft", icon: "mail" },
      rowAccentColor: "blue",
      titleHtml: "<strong>Title</strong>",
      subtitleHtml: "Subtitle",
      cornerHtml: "2 min",
      cardTime: null,
      summaryHtml: "Summary",
      cardVisual: {
        kind: "pill",
        payload: { text: "Needs review", icon: null, color: "blue" }
      },
      skipDisabled: false,
      createdAt: "2026-07-01T10:00:00.000Z",
      updatedAt: "2026-07-01T11:00:00.000Z",
      answeredAt: "2026-07-01T12:00:00.000Z",
      caller: {
        callerId: "00000000-0000-4000-8000-000000000005",
        displayName: "Steward Email",
        slug: "steward-email",
        revoked: false
      },
      bulkActions: [
        {
          displayOrder: 0,
          display: "Approve",
          icon: "check",
          value: "approve",
          popupKind: "none",
          overflow: false
        }
      ],
      linkButtons: [],
      output: {
        outputResultId: "00000000-0000-4000-8000-000000000004",
        actionValue: "approve",
        actionDisplay: "Approve",
        answeredAt: "2026-07-01T12:00:00.000Z",
        firstReadAt: null,
        readCount: 0,
        undoEligible: true
      }
    }
  ]);
});

test("human review detail lazily shapes links actions options and answerable states", async () => {
  const query = fakeQuery([
    [
      reviewRow({
        details_html: "<p>Details</p>",
        link_buttons: [
          {
            displayOrder: 0,
            display: "Open source",
            icon: "external-link",
            url: "https://example.com/source"
          }
        ]
      })
    ],
    [
      {
        input_action_id: "action-1",
        display_order: 0,
        display: "Approve",
        icon: "check",
        action_value: "approve",
        overflow: false,
        action_tone: "success",
        action_style: "solid",
        popup_kind: "none",
        popup_payload: {}
      },
      {
        input_action_id: "action-2",
        display_order: 1,
        display: "Upload",
        icon: "upload",
        action_value: "upload",
        overflow: true,
        popup_kind: "file_upload",
        popup_payload: {
          label: "Attach file",
          accept_mime_types: ["text/plain"]
        }
      }
    ],
    [
      {
        input_action_id: "action-1",
        display_order: 0,
        display: "Approve",
        option_value: "approve",
        icon: "check"
      }
    ],
    [
      {
        account_id: context.accountId,
        label: "Review account",
        tier: "hosted_paid",
        billing_status: "active",
        billing_grace_ends_at: null
      }
    ],
    [{ non_file_stored_bytes: "100", overall_stored_bytes: "100" }],
    []
  ]);

  const detail = await humanReviewDetailInTransaction(
    query,
    context,
    inputItemId
  );

  assert.equal(detail?.detailsHtml, "<p>Details</p>");
  assert.deepEqual(detail?.linkButtons, [
    {
      displayOrder: 0,
      display: "Open source",
      icon: "external-link",
      url: "https://example.com/source"
    }
  ]);
  assert.deepEqual(detail?.actions, [
    {
      displayOrder: 0,
      display: "Approve",
      icon: "check",
      value: "approve",
      overflow: false,
      tone: "success",
      style: "solid",
      popupKind: "none",
      popupPayload: {},
      answerable: true,
      options: [
        {
          displayOrder: 0,
          display: "Approve",
          value: "approve",
          icon: "check"
        }
      ]
    },
    {
      displayOrder: 1,
      display: "Upload",
      icon: "upload",
      value: "upload",
      overflow: true,
      popupKind: "file_upload",
      popupPayload: { label: "Attach file", accept_mime_types: ["text/plain"] },
      answerable: true,
      options: []
    }
  ]);
  assert.deepEqual(
    query.calls[0],
    humanReviewDetailStatement(context, inputItemId)
  );
});

test("human review detail decodes every popup payload the input writer persists", async () => {
  const submission = parseValidSubmission();
  const stored = storedRowsFromSubmission(inputItemId, submission);
  const query = detailQueryWithActions(
    stored.actions.map((action) => ({
      ...action,
      popup_payload: jsonRoundTrip(action.popup_payload)
    }))
  );

  const detail = await humanReviewDetailInTransaction(
    query,
    context,
    inputItemId
  );

  assert.deepEqual(
    detail?.actions.map((action) => [action.popupKind, action.popupPayload]),
    submission.actions.map((action) => [action.popupKind, action.popupPayload])
  );
});

test("human review detail fails loudly for malformed persisted popup payloads", async () => {
  const cases = [
    {
      popup_kind: "free_text",
      popup_payload: {
        label: "Reason",
        placeholder: null,
        default_value: null,
        min_length: null,
        max_length: null
      },
      error:
        /Malformed persisted popup_payload for input action action-1: multiline must be a boolean, got missing\./
    },
    {
      popup_kind: "free_text",
      popup_payload: {
        label: "Reason",
        placeholder: 7,
        default_value: null,
        multiline: false,
        min_length: null,
        max_length: null
      },
      error: /placeholder must be a string or null, got number\./
    },
    {
      popup_kind: "single_select",
      popup_payload: {},
      error: /label must be a string, got missing\./
    },
    {
      popup_kind: "multi_select",
      popup_payload: { label: "Pick", min_selected: "1", max_selected: 2 },
      error: /min_selected must be a finite number, got string\./
    },
    {
      popup_kind: "date_picker",
      popup_payload: {
        label: "When",
        mode: "time",
        placeholder: null,
        display_timezone: null,
        min_value: null,
        max_value: null
      },
      error: /mode must be "date" or "datetime", got string\./
    },
    {
      popup_kind: "file_upload",
      popup_payload: { label: "Attach", accept_mime_types: ["text/plain", 1] },
      error: /accept_mime_types must be an array of strings or null/
    },
    {
      popup_kind: "none",
      popup_payload: [],
      error:
        /Malformed persisted popup_payload for input action action-1: expected a JSON object\./
    }
  ];

  for (const { error, ...action } of cases) {
    await assert.rejects(
      () =>
        humanReviewDetailInTransaction(
          detailQueryWithActions([persistedAction(action)]),
          context,
          inputItemId
        ),
      error,
      `${action.popup_kind} ${JSON.stringify(action.popup_payload)}`
    );
  }
});

test("human review detail fails loudly for an unrecognized persisted popup kind", async () => {
  const query = detailQueryWithActions([
    persistedAction({ popup_kind: "mystery", popup_payload: {} })
  ]);

  await assert.rejects(
    () => humanReviewDetailInTransaction(query, context, inputItemId),
    /Unsupported persisted popup_kind for input action action-1: "mystery"/
  );
});

test("human review list decodes every card visual the input writer persists", async () => {
  const numeric = {
    label: "Confidence",
    value: 42,
    display: "42%",
    min_value: 0,
    max_value: 100
  };
  const submissions = [
    null,
    { kind: "numeric_bar", ...numeric },
    { kind: "progress_ring", ...numeric },
    { kind: "pill", text: "Hot", color: "red" }
  ].map((cardVisual) =>
    parseValidSubmission(richPublicInput({ card_visual: cardVisual }))
  );
  const query = fakeQuery([
    submissions.map((submission) => {
      const { root } = storedRowsFromSubmission(inputItemId, submission);
      return reviewRow({
        card_visual_kind: root.card_visual_kind,
        card_visual_payload: jsonRoundTrip(root.card_visual_payload)
      });
    }),
    [{ total_count: String(submissions.length) }]
  ]);

  const { rows } = await humanReviewPageInTransaction(query, context);

  assert.deepEqual(
    rows.map((row) => row.cardVisual),
    submissions.map((submission) => submission.cardVisual)
  );
});

test("human review list fails loudly for malformed persisted card visuals", async () => {
  const cases = [
    {
      card_visual_kind: "numeric_bar",
      card_visual_payload: {
        label: "Confidence",
        display: "42%",
        unit: null,
        min_value: 0,
        max_value: 100
      },
      error: new RegExp(
        `Malformed persisted card_visual_payload for input item ${inputItemId}: value must be a finite number, got missing\\.`
      )
    },
    {
      card_visual_kind: "progress_ring",
      card_visual_payload: {
        label: "Confidence",
        value: 42,
        display: "42%",
        unit: null,
        min_value: 0,
        max_value: 100,
        color: 3
      },
      error: /color must be a string or null, got number\./
    },
    {
      card_visual_kind: "pill",
      card_visual_payload: { text: "Hot", icon: null },
      error: /color must be a string, got missing\./
    },
    {
      card_visual_kind: "pill",
      card_visual_payload: "Hot",
      error: /card_visual_payload for input item .+: expected a JSON object\./
    },
    {
      card_visual_kind: null,
      card_visual_payload: [],
      error: /card_visual_payload for input item .+: expected a JSON object\./
    },
    {
      card_visual_kind: "sparkline",
      card_visual_payload: {},
      error: new RegExp(
        `Unsupported persisted card_visual_kind for input item ${inputItemId}: "sparkline"`
      )
    }
  ];

  for (const { error, ...overrides } of cases) {
    await assert.rejects(
      () =>
        humanReviewPageInTransaction(
          fakeQuery([[reviewRow(overrides)], [{ total_count: "1" }]]),
          context
        ),
      error,
      JSON.stringify(overrides)
    );
  }
});

test("human review detail returns null for cross-account or missing rows", async () => {
  const query = fakeQuery([[]]);

  const detail = await humanReviewDetailInTransaction(
    query,
    context,
    inputItemId
  );

  assert.equal(detail, null);
  assert.deepEqual(query.calls[0].values, [context.accountId, inputItemId]);
});

test("human account banner metadata reuses account status shaping under human account context", async () => {
  const query = fakeQuery([
    [
      {
        account_id: context.accountId,
        label: "Review account",
        tier: "hosted_free",
        billing_status: "not_applicable",
        billing_grace_ends_at: null
      }
    ],
    [
      {
        queued_input_items: "9",
        non_file_stored_bytes: "100",
        overall_stored_bytes: "100"
      }
    ],
    [],
    [{ used_units: "17" }],
    [{ used_units: "3" }],
    [{ used_units: "450" }]
  ]);

  const banner = await humanReviewAccountBannerInTransaction(query, context);

  assert.equal(banner.ok, true);
  assert.equal(banner.ok ? banner.data.account_id : null, context.accountId);
  assert.equal(banner.ok ? banner.data.file_upload_enabled : null, false);
  assert.deepEqual(
    banner.ok
      ? banner.data.usage.map(({ limitName, label, used, limit }) => ({
          limitName,
          label,
          used,
          limit
        }))
      : null,
    [
      {
        limitName: "input_submissions_per_calendar_month",
        label: "Monthly input submissions",
        used: 17,
        limit: 5_000
      },
      {
        limitName: "input_submissions_per_day",
        label: "Daily input submissions",
        used: 3,
        limit: 1_000
      },
      {
        limitName: "authenticated_caller_api_requests_per_calendar_month",
        label: "Monthly caller API requests",
        used: 450,
        limit: 100_000
      },
      {
        limitName: "queued_input_items",
        label: "Queued input items",
        used: 9,
        limit: 1_000
      }
    ]
  );
  assert.equal(query.calls.length, 6);
  assert.deepEqual(query.calls[0].values, [context.accountId]);
  assert.match(query.calls[1].sql, /agent_outbox_account_stock_usage\(\$1\)/);
  assert.equal(
    query.calls.filter((call) =>
      /agent_outbox_account_stock_usage/.test(call.sql)
    ).length,
    1
  );
  assert.equal("queued_input_items" in (banner.ok ? banner.data : {}), false);
});

test("browser fixture bypass requires test environment and explicit fixture gate", () => {
  withProcessEnv(
    { APP_ENV: undefined, AGENT_OUTBOX_BROWSER_FIXTURE: undefined },
    () => {
      assert.equal(humanBrowserFixtureEnabled(), false);

      process.env.APP_ENV = "test";
      assert.equal(humanBrowserFixtureEnabled(), false);

      process.env.APP_ENV = "development";
      process.env.AGENT_OUTBOX_BROWSER_FIXTURE = "1";
      assert.equal(humanBrowserFixtureEnabled(), false);

      process.env.APP_ENV = "test";
      withProcessEnv({ NODE_ENV: "production" }, () => {
        assert.equal(humanBrowserFixtureEnabled(), false);
      });
      withProcessEnv({ NODE_ENV: "test" }, () => {
        assert.equal(humanBrowserFixtureEnabled(), true);
      });
    }
  );
});

test("human action form parser rejects malformed hidden fields before database writes", () => {
  const validAnswer = answerForm();
  assert.deepEqual(parseHumanAnswerForm(validAnswer), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "approve",
    response: { kind: "free_text", text: "Approved with one edit." }
  });

  const emptyTextAnswer = answerForm();
  emptyTextAnswer.set("response.text", "");
  assert.deepEqual(parseHumanAnswerForm(emptyTextAnswer), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "approve",
    response: { kind: "free_text", text: "" }
  });

  const invalidAnswer = answerForm();
  invalidAnswer.set("inputItemId", "not-a-uuid");
  assert.deepEqual(parseHumanAnswerForm(invalidAnswer), { ok: false });

  const invalidPopup = answerForm();
  invalidPopup.set("popupKind", "file_upload");
  assert.deepEqual(parseHumanAnswerForm(invalidPopup), { ok: false });

  const validFileUpload = answerForm();
  const uploadedFile = new File(["file bytes"], "receipt.pdf", {
    type: "application/pdf"
  });
  validFileUpload.set("actionValue", "upload");
  validFileUpload.set("popupKind", "file_upload");
  validFileUpload.delete("response.text");
  validFileUpload.set("response.file", uploadedFile);
  assert.deepEqual(parseHumanAnswerForm(validFileUpload), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "upload",
    response: { kind: "file_upload", file: uploadedFile }
  });

  const civilDate = answerForm();
  civilDate.set("actionValue", "pick_date");
  civilDate.set("popupKind", "date_picker");
  civilDate.set("response.mode", "date");
  civilDate.set("response.value_date", "2026-07-15");
  assert.deepEqual(parseHumanAnswerForm(civilDate), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "pick_date",
    response: {
      kind: "date_picker",
      mode: "date",
      value_date: "2026-07-15",
      display_timezone: null
    }
  });

  const configuredCivilDate = answerForm();
  configuredCivilDate.set("actionValue", "pick_date");
  configuredCivilDate.set("popupKind", "date_picker");
  configuredCivilDate.set("response.mode", "date");
  configuredCivilDate.set("response.display_timezone", "America/New_York");
  configuredCivilDate.set("response.value_date", "2026-07-15");
  assert.deepEqual(parseHumanAnswerForm(configuredCivilDate), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "pick_date",
    response: {
      kind: "date_picker",
      mode: "date",
      value_date: "2026-07-15",
      display_timezone: "America/New_York"
    }
  });

  const datetimeWithoutTimezone = answerForm();
  datetimeWithoutTimezone.set("popupKind", "date_picker");
  datetimeWithoutTimezone.set("response.mode", "datetime");
  datetimeWithoutTimezone.set("response.value_local", "2026-07-16T09:30");
  assert.deepEqual(parseHumanAnswerForm(datetimeWithoutTimezone), {
    ok: false
  });

  const invalidDate = answerForm();
  invalidDate.set("popupKind", "date_picker");
  invalidDate.set("response.mode", "datetime");
  invalidDate.set("response.display_timezone", "UTC");
  assert.deepEqual(parseHumanAnswerForm(invalidDate), { ok: false });

  const localDateTime = answerForm();
  localDateTime.set("actionValue", "pick_datetime");
  localDateTime.set("popupKind", "date_picker");
  localDateTime.set("response.mode", "datetime");
  localDateTime.set("response.display_timezone", "UTC");
  localDateTime.set("response.value_local", "2026-07-16T09:30");
  assert.deepEqual(parseHumanAnswerForm(localDateTime), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "pick_datetime",
    response: {
      kind: "date_picker",
      mode: "datetime",
      value_utc: "2026-07-16T09:30:00.000Z",
      display_timezone: "UTC"
    }
  });

  const localDateTimeWithSeconds = answerForm();
  localDateTimeWithSeconds.set("actionValue", "pick_datetime");
  localDateTimeWithSeconds.set("popupKind", "date_picker");
  localDateTimeWithSeconds.set("response.mode", "datetime");
  localDateTimeWithSeconds.set("response.display_timezone", "UTC");
  localDateTimeWithSeconds.set("response.value_local", "2026-07-16T09:30:15");
  assert.deepEqual(parseHumanAnswerForm(localDateTimeWithSeconds), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "pick_datetime",
    response: {
      kind: "date_picker",
      mode: "datetime",
      value_utc: "2026-07-16T09:30:15.000Z",
      display_timezone: "UTC"
    }
  });

  const newYorkDateTime = answerForm();
  newYorkDateTime.set("actionValue", "pick_datetime");
  newYorkDateTime.set("popupKind", "date_picker");
  newYorkDateTime.set("response.mode", "datetime");
  newYorkDateTime.set("response.display_timezone", "America/New_York");
  newYorkDateTime.set("response.value_local", "2026-01-15T09:30");
  assert.deepEqual(parseHumanAnswerForm(newYorkDateTime), {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "pick_datetime",
    response: {
      kind: "date_picker",
      mode: "datetime",
      value_utc: "2026-01-15T14:30:00.000Z",
      display_timezone: "America/New_York"
    }
  });

  const impossibleDateTime = answerForm();
  impossibleDateTime.set("popupKind", "date_picker");
  impossibleDateTime.set("response.mode", "datetime");
  impossibleDateTime.set("response.display_timezone", "UTC");
  impossibleDateTime.set("response.value_local", "2026-02-30T09:30");
  assert.deepEqual(parseHumanAnswerForm(impossibleDateTime), { ok: false });

  const impossibleTimezone = answerForm();
  impossibleTimezone.set("popupKind", "date_picker");
  impossibleTimezone.set("response.mode", "datetime");
  impossibleTimezone.set("response.display_timezone", "Not/AZone");
  impossibleTimezone.set("response.value_local", "2026-07-16T09:30");
  assert.deepEqual(parseHumanAnswerForm(impossibleTimezone), { ok: false });

  const dstGap = answerForm();
  dstGap.set("popupKind", "date_picker");
  dstGap.set("response.mode", "datetime");
  dstGap.set("response.display_timezone", "America/New_York");
  dstGap.set("response.value_local", "2026-03-08T02:30");
  assert.deepEqual(parseHumanAnswerForm(dstGap), { ok: false });

  assert.deepEqual(parseBulkHumanAnswersForm(bulkForm()), {
    ok: true,
    mutationId,
    actionValue: "approve",
    items: [{ inputItemId, callerId, expectedRevision: 2 }]
  });

  const invalidBulk = bulkForm();
  invalidBulk.append("bulkItem", JSON.stringify({ inputItemId: "bad" }));
  assert.deepEqual(parseBulkHumanAnswersForm(invalidBulk), { ok: false });

  const duplicateBulk = bulkForm();
  duplicateBulk.append(
    "bulkItem",
    JSON.stringify({
      inputItemId,
      callerId,
      expectedRevision: 2
    })
  );
  assert.deepEqual(parseBulkHumanAnswersForm(duplicateBulk), { ok: false });

  const oversizedBulk = new FormData();
  oversizedBulk.set("mutationId", mutationId);
  oversizedBulk.set("bulkActionValue", "approve");
  for (let index = 0; index <= MAX_BULK_HUMAN_ANSWER_ITEMS; index += 1) {
    oversizedBulk.append(
      "bulkItem",
      JSON.stringify({
        inputItemId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        callerId,
        expectedRevision: 2
      })
    );
  }
  assert.deepEqual(parseBulkHumanAnswersForm(oversizedBulk), { ok: false });

  assert.deepEqual(parseUndoHumanAnswerForm(undoForm()), {
    ok: true,
    mutationId,
    targets: [{ inputItemId, callerId, outputResultId }]
  });

  // Undoing a bulk answer repeats the three fields once per answered item.
  const secondInputItemId = "00000000-0000-4000-8000-0000000000a2";
  const secondOutputResultId = "00000000-0000-4000-8000-0000000000b2";
  const bulkUndo = undoForm();
  bulkUndo.append("inputItemId", secondInputItemId);
  bulkUndo.append("callerId", callerId);
  bulkUndo.append("outputResultId", secondOutputResultId);
  assert.deepEqual(parseUndoHumanAnswerForm(bulkUndo), {
    ok: true,
    mutationId,
    targets: [
      { inputItemId, callerId, outputResultId },
      {
        inputItemId: secondInputItemId,
        callerId,
        outputResultId: secondOutputResultId
      }
    ]
  });

  const invalidUndo = undoForm();
  invalidUndo.set("outputResultId", "not-a-uuid");
  assert.deepEqual(parseUndoHumanAnswerForm(invalidUndo), { ok: false });

  // Ids are accepted only in the lowercase form the server issues, so a
  // request's ids always equal the ids of the rows reported back for it.
  const uppercaseAnswer = answerForm();
  uppercaseAnswer.set("inputItemId", secondInputItemId.toUpperCase());
  assert.deepEqual(parseHumanAnswerForm(uppercaseAnswer), { ok: false });
  const uppercaseBulk = new FormData();
  uppercaseBulk.set("mutationId", mutationId);
  uppercaseBulk.set("bulkActionValue", "approve");
  uppercaseBulk.append(
    "bulkItem",
    JSON.stringify({
      inputItemId: secondInputItemId.toUpperCase(),
      callerId,
      expectedRevision: 2
    })
  );
  assert.deepEqual(parseBulkHumanAnswersForm(uppercaseBulk), { ok: false });
  const uppercaseUndo = undoForm();
  uppercaseUndo.set("inputItemId", secondInputItemId.toUpperCase());
  assert.deepEqual(parseUndoHumanAnswerForm(uppercaseUndo), { ok: false });
  // Every other id field holds to the same rule: an id parses in lowercase
  // and is refused in uppercase.
  const lettered = "00000000-0000-4000-8000-00000000abcd";
  for (const field of ["mutationId", "callerId"]) {
    const lowercase = answerForm();
    lowercase.set(field, lettered);
    assert.equal(parseHumanAnswerForm(lowercase).ok, true, field);
    const uppercase = answerForm();
    uppercase.set(field, lettered.toUpperCase());
    assert.deepEqual(parseHumanAnswerForm(uppercase), { ok: false }, field);
    const mixedCase = answerForm();
    mixedCase.set(field, lettered.replace("abcd", "aBcd"));
    assert.deepEqual(parseHumanAnswerForm(mixedCase), { ok: false }, field);
  }
  for (const field of ["mutationId", "callerId", "outputResultId"]) {
    const lowercase = undoForm();
    lowercase.set(field, lettered);
    assert.equal(parseUndoHumanAnswerForm(lowercase).ok, true, field);
    const uppercase = undoForm();
    uppercase.set(field, lettered.toUpperCase());
    assert.deepEqual(parseUndoHumanAnswerForm(uppercase), { ok: false }, field);
  }
  for (const field of ["mutationId", "callerId"]) {
    /** @param {string} id */
    const bulkWith = (id) => {
      const form = new FormData();
      form.set("mutationId", field === "mutationId" ? id : mutationId);
      form.set("bulkActionValue", "approve");
      form.append(
        "bulkItem",
        JSON.stringify({
          inputItemId: secondInputItemId,
          callerId: field === "callerId" ? id : callerId,
          expectedRevision: 2
        })
      );
      return form;
    };
    assert.equal(parseBulkHumanAnswersForm(bulkWith(lettered)).ok, true, field);
    assert.deepEqual(
      parseBulkHumanAnswersForm(bulkWith(lettered.toUpperCase())),
      { ok: false },
      field
    );
  }

  const unpairedUndo = undoForm();
  unpairedUndo.append("inputItemId", secondInputItemId);
  assert.deepEqual(parseUndoHumanAnswerForm(unpairedUndo), { ok: false });

  const duplicateUndo = undoForm();
  duplicateUndo.append("inputItemId", inputItemId);
  duplicateUndo.append("callerId", callerId);
  duplicateUndo.append("outputResultId", secondOutputResultId);
  assert.deepEqual(parseUndoHumanAnswerForm(duplicateUndo), { ok: false });

  const oversizedUndo = new FormData();
  oversizedUndo.set("mutationId", mutationId);
  for (let index = 0; index <= MAX_BULK_HUMAN_ANSWER_ITEMS; index += 1) {
    oversizedUndo.append(
      "inputItemId",
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
    );
    oversizedUndo.append("callerId", callerId);
    oversizedUndo.append("outputResultId", outputResultId);
  }
  assert.deepEqual(parseUndoHumanAnswerForm(oversizedUndo), { ok: false });
});

test("a mutation id is taken from the form, minted when absent, and rejected when malformed", () => {
  const parsers = /** @type {const} */ ([
    [parseHumanAnswerForm, answerForm],
    [parseBulkHumanAnswersForm, bulkForm],
    [parseUndoHumanAnswerForm, undoForm]
  ]);
  for (const [parse, form] of parsers) {
    const supplied = parse(form());
    assert.equal(supplied.ok && supplied.mutationId, mutationId, parse.name);

    // A form posted without script has no id and cannot retry.
    const withoutId = form();
    withoutId.delete("mutationId");
    const first = parse(withoutId);
    const second = parse(withoutId);
    assert.equal(first.ok && second.ok, true, parse.name);
    assert.match(
      first.ok ? first.mutationId : "",
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    assert.notEqual(
      first.ok && first.mutationId,
      second.ok && second.mutationId,
      parse.name
    );

    for (const malformed of ["", "retry-1", `${mutationId}x`]) {
      const invalid = form();
      invalid.set("mutationId", malformed);
      assert.deepEqual(parse(invalid), { ok: false }, parse.name);
    }
  }
});

test("human answer forms accept unstorable strings in non-persisted view fields", () => {
  const expectedAnswer = {
    ok: true,
    mutationId,
    inputItemId,
    callerId,
    expectedRevision: 2,
    actionValue: "approve",
    response: { kind: "free_text", text: "Approved with one edit." }
  };
  const expectedBulk = {
    ok: true,
    mutationId,
    actionValue: "approve",
    items: [{ inputItemId, callerId, expectedRevision: 2 }]
  };
  for (const invalid of ["\0", "\ud800", "\udc00"]) {
    for (const key of ["view.status", "view.search", "noticeAction"]) {
      assert.deepEqual(
        parseHumanAnswerForm(formWithRawString(answerForm(), key, invalid)),
        expectedAnswer,
        key
      );

      assert.deepEqual(
        parseBulkHumanAnswersForm(formWithRawString(bulkForm(), key, invalid)),
        expectedBulk,
        key
      );
    }
  }
});

test("human answer forms reject unstorable persisted strings", () => {
  const nonAscii = answerForm();
  nonAscii.set("response.text", "Approuvé — ✓");
  nonAscii.set("feedback", "Merci 🙏");
  assert.equal(parseHumanAnswerForm(nonAscii).ok, true);

  for (const invalid of ["\0", "\ud800", "\udc00"]) {
    for (const [key, popupKind] of [
      ["inputItemId", "none"],
      ["callerId", "none"],
      ["actionValue", "none"],
      ["response.text", "free_text"],
      ["response.value", "single_select"],
      ["response.values", "multi_select"],
      ["response.value_date", "date_picker"],
      ["response.display_timezone", "date_picker"],
      ["feedback", "none"]
    ]) {
      const form = answerForm();
      form.set("popupKind", popupKind);
      form.set("response.mode", "date");
      form.set("response.value_date", "2026-07-15");
      assert.deepEqual(
        parseHumanAnswerForm(formWithRawString(form, key, `value${invalid}`)),
        { ok: false },
        key
      );
    }

    for (const key of ["bulkActionValue", `feedback.${inputItemId}`]) {
      assert.deepEqual(
        parseBulkHumanAnswersForm(
          formWithRawString(bulkForm(), key, `value${invalid}`)
        ),
        { ok: false },
        key
      );
    }
  }
});

test("human forms accept independent feedback and reject non-text or duplicate feedback", () => {
  const form = answerForm();
  form.set("feedback", "Keep this qualification.");
  const textAnswer = parseHumanAnswerForm(form);
  assert.equal(textAnswer.ok, true);
  assert.equal(textAnswer.feedback, "Keep this qualification.");
  form.set("popupKind", "none");
  const quickAnswer = parseHumanAnswerForm(form);
  assert.equal(quickAnswer.ok, true);
  assert.deepEqual(quickAnswer.response, { kind: "none" });
  assert.equal(quickAnswer.feedback, "Keep this qualification.");
  form.append("feedback", "Duplicate");
  assert.equal(parseHumanAnswerForm(form).ok, false);
  form.set("feedback", new File(["no"], "feedback.txt"));
  assert.equal(parseHumanAnswerForm(form).ok, false);
  const bulk = bulkForm();
  bulk.set(`feedback.${inputItemId}`, "Bulk qualification.");
  const parsed = parseBulkHumanAnswersForm(bulk);
  assert.equal(parsed.ok, true);
  assert.equal(
    parsed.items.find((item) => item.inputItemId === inputItemId)?.feedback,
    "Bulk qualification."
  );
});

test("multiline answers keep the browser's line breaks after multipart submission", async () => {
  const text = "line one\nline two\nline three";
  const feedback = "First note.\nSecond note.";
  const form = answerForm();
  form.set("response.text", text);
  form.set("feedback", feedback);
  const submitted = await multipartRoundTrip(form);
  assert.equal(submitted.get("response.text"), text.replaceAll("\n", "\r\n"));

  const parsed = parseHumanAnswerForm(submitted);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.response, { kind: "free_text", text });
  assert.equal(parsed.feedback, feedback);
  const stored = validatedResponsePayload(
    {
      popupKind: "free_text",
      popupPayload: {
        label: "Reply",
        placeholder: null,
        default_value: null,
        multiline: true,
        min_length: null,
        max_length: text.length
      }
    },
    parsed.response,
    parsed.feedback
  );
  assert.equal(stored.ok, true);
  assert.deepEqual(stored.responsePayload, { text, feedback });

  const bulk = bulkForm();
  bulk.set(`feedback.${inputItemId}`, "Old line\rClassic Mac line");
  const parsedBulk = parseBulkHumanAnswersForm(await multipartRoundTrip(bulk));
  assert.equal(parsedBulk.ok, true);
  assert.equal(parsedBulk.items[0]?.feedback, "Old line\nClassic Mac line");
});

test("human mutation body limit accepts the exact byte boundary and counts invalid lengths", async () => {
  const encoded = "feedback=accepted";
  for (const length of [
    undefined,
    "",
    "not-a-length",
    "1",
    String(encoded.length)
  ]) {
    const body = await readFormDataWithLimit(
      new Request("https://agent-outbox.test/human/mutations", {
        method: "POST",
        body: encoded,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...(length === undefined ? {} : { "content-length": length })
        }
      }),
      encoded.length
    );
    assert.ok(body.ok);
    assert.equal(body.formData.get("feedback"), "accepted");
  }
});

test("datetime picker bounds offer only minutes the server accepts", () => {
  const cases = [
    {
      timezone: "UTC",
      min: "2026-07-01T00:00:30Z",
      max: "2026-07-31T23:59:59.999Z",
      renderedMin: "2026-07-01T00:01",
      renderedMax: "2026-07-31T23:59"
    },
    {
      timezone: "UTC",
      min: "2026-07-01T00:00:00.000000001Z",
      max: "2026-07-31T23:59:00Z",
      renderedMin: "2026-07-01T00:01",
      renderedMax: "2026-07-31T23:59"
    },
    {
      timezone: "UTC",
      min: "2026-07-01T00:00:00.000Z",
      max: "2026-07-31T23:59:00.000Z",
      renderedMin: "2026-07-01T00:00",
      renderedMax: "2026-07-31T23:59"
    },
    {
      timezone: "America/New_York",
      min: "2026-02-01T04:59:30Z",
      max: "2026-02-02T04:59:59Z",
      renderedMin: "2026-02-01T00:00",
      renderedMax: "2026-02-01T23:59"
    },
    {
      timezone: "Asia/Kolkata",
      min: "2026-03-10T10:15:41.512345678Z",
      max: "2026-03-10T18:29:30Z",
      renderedMin: "2026-03-10T15:46",
      renderedMax: "2026-03-10T23:59"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T05:59:30Z",
      max: "2026-11-01T08:00:00Z",
      renderedMin: "2026-11-01T02:00",
      renderedMax: "2026-11-01T03:00"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T06:30:00Z",
      max: "2026-11-01T08:00:00Z",
      renderedMin: "2026-11-01T02:00",
      renderedMax: "2026-11-01T03:00"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T05:59:00.000000001Z",
      max: "2026-11-01T08:00:00Z",
      renderedMin: "2026-11-01T02:00",
      renderedMax: "2026-11-01T03:00"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T05:30:00Z",
      max: "2026-11-01T08:00:00Z",
      renderedMin: "2026-11-01T01:30",
      renderedMax: "2026-11-01T03:00"
    },
    {
      timezone: "Australia/Lord_Howe",
      min: "2026-04-04T14:59:30Z",
      max: "2026-04-04T16:30:00Z",
      renderedMin: "2026-04-05T01:30",
      renderedMax: "2026-04-05T03:00"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T05:45:00Z",
      max: "2026-11-01T06:30:00Z",
      renderedMin: "2026-11-01T01:45",
      renderedMax: "2026-11-01T01:59"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T05:00:00Z",
      max: "2026-11-01T06:30:00Z",
      renderedMin: "2026-11-01T01:00",
      renderedMax: "2026-11-01T01:59"
    },
    {
      timezone: "America/New_York",
      min: "2026-11-01T04:00:00Z",
      max: "2026-11-01T05:30:00.000000001Z",
      renderedMin: "2026-11-01T00:00",
      renderedMax: "2026-11-01T01:30"
    },
    {
      timezone: "Australia/Lord_Howe",
      min: "2026-04-04T14:00:00Z",
      max: "2026-04-04T14:45:00Z",
      renderedMin: "2026-04-05T01:00",
      renderedMax: "2026-04-05T01:29"
    },
    {
      timezone: "Australia/Lord_Howe",
      min: "2026-04-04T15:15:00Z",
      max: "2026-04-04T15:20:30Z",
      renderedMin: "2026-04-05T01:45",
      renderedMax: "2026-04-05T01:50"
    },
    {
      timezone: "Australia/Lord_Howe",
      min: "2026-04-04T14:45:00Z",
      max: "2026-04-04T15:15:00Z",
      renderedMin: "2026-04-05T01:30",
      renderedMax: "2026-04-05T01:45"
    },
    {
      timezone: "America/New_York",
      min: "2026-03-08T06:59:30Z",
      max: "2026-03-08T07:01:00Z",
      renderedMin: "2026-03-08T03:00",
      renderedMax: "2026-03-08T03:01"
    },
    ...["0999", "0099", "0001"].map((year) => ({
      timezone: "UTC",
      min: `${year}-01-02T00:00:00Z`,
      max: `${year}-01-02T00:02:00Z`,
      renderedMin: `${year}-01-02T00:00`,
      renderedMax: `${year}-01-02T00:02`
    })),
    {
      timezone: "UTC",
      min: "0001-01-01T00:00:00Z",
      max: "0001-01-01T00:01:00Z",
      renderedMin: "0001-01-01T00:00",
      renderedMax: "0001-01-01T00:01"
    }
  ];

  for (const { timezone, min, max, renderedMin, renderedMax } of cases) {
    const lower = localDateTimeBound(min, timezone, "up");
    const upper = localDateTimeBound(max, timezone, "down");
    assert.equal(lower, renderedMin, `${min} in ${timezone}`);
    assert.equal(upper, renderedMax, `${max} in ${timezone}`);

    const action = acceptedDatetimeAction(timezone, min, max);
    const submit = (/** @type {string} */ valueLocal) =>
      submitDatetime(action, valueLocal).ok;
    assert.equal(submit(lower), true, `${lower} in ${timezone}`);
    assert.equal(submit(shiftLocalMinute(lower, -1)), false);
    assert.equal(submit(upper), true, `${upper} in ${timezone}`);
    assert.equal(submit(shiftLocalMinute(upper, 1)), false);
  }
});

test("datetime picker preserves the server's actual occurrence choice", () => {
  for (const { timezone, local, utc } of [
    {
      timezone: "America/New_York",
      local: "2026-11-01T01:50",
      utc: "2026-11-01T05:50:00.000Z"
    },
    {
      timezone: "Australia/Lord_Howe",
      local: "2026-04-05T01:45",
      utc: "2026-04-04T15:15:00.000Z"
    }
  ]) {
    const result = submitDatetime(acceptedDatetimeAction(timezone), local);
    assert.equal(result.ok, true);
    if (result.ok)
      assert.deepEqual(result.responsePayload, {
        mode: "datetime",
        value_utc: utc,
        display_timezone: timezone
      });
  }
});

test("datetime picker handles unbounded, empty-minute and invalid bounds", () => {
  assert.equal(localDateTimeBound(null, "UTC", "up"), undefined);
  assert.equal(localDateTimeBound(null, "UTC", "down"), undefined);
  for (const rounding of /** @type {const} */ (["up", "down"])) {
    assert.equal(localDateTimeBound("not-a-date", "UTC", rounding), undefined);
    assert.equal(
      localDateTimeBound("2026-01-01T00:00:00Z", "invalid-zone", rounding),
      undefined
    );
  }
  for (const { min, max } of [
    { min: "2026-07-01T00:00:30Z", max: "2026-07-01T00:00:59.999999999Z" },
    { min: "2026-07-01T00:00:00.000000001Z", max: "2026-07-01T00:00:59Z" }
  ]) {
    const action = acceptedDatetimeAction("UTC", min, max);
    const lower = localDateTimeBound(min, "UTC", "up");
    const upper = localDateTimeBound(max, "UTC", "down");
    assert.equal(lower, "2026-07-01T00:01");
    assert.equal(upper, "2026-07-01T00:00");
    assert.equal(submitDatetime(action, lower).ok, false);
    assert.equal(submitDatetime(action, upper).ok, false);
  }
  for (const [min, max] of [
    [null, "2026-11-01T06:30:00Z"],
    ["2026-11-01T05:45:00Z", null],
    [null, null]
  ]) {
    const action = acceptedDatetimeAction("America/New_York", min, max);
    assert.equal(submitDatetime(action, "2026-11-01T01:50").ok, true);
    if (min)
      assert.equal(
        localDateTimeBound(min, "America/New_York", "up"),
        "2026-11-01T01:45"
      );
    if (max)
      assert.equal(
        localDateTimeBound(max, "America/New_York", "down"),
        "2026-11-01T01:59"
      );
  }
  const spring = acceptedDatetimeAction("America/New_York");
  assert.equal(submitDatetime(spring, "2026-03-08T02:30").ok, false);
  for (const year of ["0001", "0099", "0999"]) {
    const action = acceptedDatetimeAction("UTC", `${year}-01-01T00:00:00Z`);
    const result = submitDatetime(action, `${year}-01-02T00:00`);
    assert.equal(result.ok, true);
    if (result.ok)
      assert.deepEqual(result.responsePayload, {
        mode: "datetime",
        value_utc: `${year}-01-02T00:00:00.000Z`,
        display_timezone: "UTC"
      });
    assert.equal(submitDatetime(action, `${year}-02-29T00:00`).ok, false);
  }
});

/** @param {string} timezone @param {string | null} [min] @param {string | null} [max] */
function acceptedDatetimeAction(timezone, min = null, max = null) {
  const submission = parseValidSubmission(
    richPublicInput({
      actions: [
        {
          display: "Schedule",
          icon: "calendar",
          value: "pick_datetime",
          overflow: false,
          popup: {
            kind: "date_picker",
            label: "Choose time",
            mode: "datetime",
            display_timezone: timezone,
            min_value: min,
            max_value: max
          }
        }
      ]
    })
  );
  const action = submission.actions[0];
  return {
    ...action,
    popupKind: /** @type {const} */ ("date_picker"),
    popupPayload:
      /** @type {import("../src/server/input-schema.ts").NormalizedDatePickerPopupPayload} */ (
        action.popupPayload
      )
  };
}

/** @param {ReturnType<typeof acceptedDatetimeAction>} action @param {string} valueLocal */
function submitDatetime(action, valueLocal) {
  const form = answerForm();
  form.set("actionValue", action.value);
  form.set("popupKind", "date_picker");
  form.set("response.mode", "datetime");
  form.set(
    "response.display_timezone",
    String(action.popupPayload.display_timezone)
  );
  form.set("response.value_local", valueLocal);
  const parsed = parseHumanAnswerForm(form);
  return parsed.ok ? validatedResponsePayload(action, parsed.response) : parsed;
}

test("browser fixture renders queue timestamps against a frozen reference", () => {
  // Marketing screenshots are hash-attested per release and re-captured by
  // make release-check, so fixture renders must not read the wall clock.
  const labels = browserFixtureDesignReviewDetails().map((detail) =>
    formatQueueTimestamp(detail.updatedAt, BROWSER_FIXTURE_REFERENCE_TIME)
  );
  assert.deepEqual(labels, [
    "42 min. ago",
    "43 min. ago",
    "44 min. ago",
    "45 min. ago",
    "46 min. ago",
    "47 min. ago",
    "48 min. ago"
  ]);
});

test("visual unit suffixes do not duplicate formatted display units", () => {
  assert.equal(visualUnitSuffix("42ms", "ms"), null);
  assert.equal(visualUnitSuffix("42 ms", "ms"), null);
  assert.equal(visualUnitSuffix("42%", "%"), null);
  assert.equal(visualUnitSuffix("42", "%"), "%");
  assert.equal(visualUnitSuffix("42", "ms"), " ms");
  assert.equal(visualUnitSuffix("42", ""), null);
  assert.equal(visualUnitSuffix("42", null), null);
});

/**
 * Native FormData replaces lone surrogates with U+FFFD. Preserve raw strings
 * here to exercise the parser's Unicode validation at its public boundary.
 * @param {FormData} formData
 * @param {string} key
 * @param {string} value
 */
function formWithRawString(formData, key, value) {
  formData.set(key, value);
  if (value.isWellFormed()) return formData;
  const entries = [...formData.entries()].filter(([name]) => name !== key);
  entries.push([key, value]);
  formData.get = (name) => entries.find(([key]) => key === name)?.[1] ?? null;
  formData.getAll = (name) =>
    entries.filter(([key]) => key === name).map(([, value]) => value);
  formData.values = function* () {
    for (const [, value] of entries) yield value;
    return undefined;
  };
  return formData;
}

/** @param {FormData} formData */
function multipartRoundTrip(formData) {
  return new Request("https://agent-outbox.test/human/mutations", {
    method: "POST",
    body: formData
  }).formData();
}

/**
 * @param {string} value
 * @param {number} minutes
 */
function shiftLocalMinute(value, minutes) {
  return new Date(Date.parse(`${value}Z`) + minutes * 60_000)
    .toISOString()
    .slice(0, 16);
}

function answerForm() {
  const formData = new FormData();
  formData.set("mutationId", mutationId);
  formData.set("inputItemId", inputItemId);
  formData.set("callerId", callerId);
  formData.set("expectedRevision", "2");
  formData.set("actionValue", "approve");
  formData.set("popupKind", "free_text");
  formData.set("response.text", "Approved with one edit.");
  return formData;
}

function bulkForm() {
  const formData = new FormData();
  formData.set("mutationId", mutationId);
  formData.set("bulkActionValue", "approve");
  formData.append(
    "bulkItem",
    JSON.stringify({
      inputItemId,
      callerId,
      expectedRevision: 2
    })
  );
  return formData;
}

function undoForm() {
  const formData = new FormData();
  formData.set("mutationId", mutationId);
  formData.set("inputItemId", inputItemId);
  formData.set("callerId", callerId);
  formData.set("outputResultId", outputResultId);
  return formData;
}

/**
 * @param {Partial<QueryResultRow>} overrides
 * @returns {QueryResultRow}
 */
function reviewRow(overrides = {}) {
  return {
    input_item_id: inputItemId,
    caller_item_id: "caller-item-1",
    status: "pending",
    priority: "high",
    current_revision: 2,
    row_type_display: "Email Draft",
    row_type_icon: "mail",
    row_accent_color: "blue",
    title_html: "<strong>Title</strong>",
    subtitle_html: "Subtitle",
    corner_html: "2 min",
    card_time: null,
    summary_html: "Summary",
    details_html: null,
    card_visual_kind: "pill",
    card_visual_payload: { text: "Needs review", icon: null, color: "blue" },
    skip_disabled: false,
    created_at: "2026-07-01T10:00:00.000Z",
    updated_at: "2026-07-01T11:00:00.000Z",
    answered_at: null,
    caller_id: "00000000-0000-4000-8000-000000000005",
    caller_display_name: "Steward Email",
    caller_slug: "steward-email",
    caller_revoked_at: null,
    output_result_id: null,
    output_action_value: null,
    output_action_display: null,
    output_answered_at: null,
    output_first_read_at: null,
    output_read_count: null,
    bulk_actions: [
      {
        displayOrder: 0,
        display: "Approve",
        icon: "check",
        value: "approve",
        popupKind: "none",
        overflow: false
      }
    ],
    link_buttons: [],
    ...overrides
  };
}

/**
 * Mirrors the JSON.stringify write into a jsonb column.
 * @param {unknown} value
 * @returns {unknown}
 */
function jsonRoundTrip(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * @param {Partial<QueryResultRow>} overrides
 * @returns {QueryResultRow}
 */
function persistedAction(overrides) {
  return {
    input_action_id: "action-1",
    display_order: 0,
    display: "Respond",
    icon: "check",
    action_value: "respond",
    overflow: false,
    action_tone: null,
    action_style: null,
    popup_kind: "none",
    popup_payload: {},
    ...overrides
  };
}

/**
 * @param {QueryResultRow[]} actions
 * @returns {MockProductTransactionQuery}
 */
function detailQueryWithActions(actions) {
  return fakeQuery([
    [reviewRow()],
    actions,
    [],
    [
      {
        account_id: context.accountId,
        label: "Review account",
        tier: "hosted_paid",
        billing_status: "active",
        billing_grace_ends_at: null
      }
    ],
    [{ non_file_stored_bytes: "100", overall_stored_bytes: "100" }],
    []
  ]);
}

test("fixture search decodes references and title sort uses the visible title", () =>
  withProcessEnv({ AGENT_OUTBOX_BROWSER_COVERAGE_FIXTURE: "1" }, () => {
    const page = browserFixtureReviewPage(
      {
        ...defaultHumanReviewView,
        status: "answered",
        search: "<noreply@github.com>"
      },
      { includePaginationRows: true }
    );
    assert.ok(
      page.rows.some((row) =>
        row.subtitleHtml.includes("GitHub &lt;noreply@github.com&gt;")
      )
    );
    assert.equal(
      browserFixtureReviewPage(
        { ...defaultHumanReviewView, status: "answered", search: "lt;" },
        { includePaginationRows: true }
      ).rows.length,
      0
    );
    const template = page.rows[0];
    const rows = [
      { ...template, titleHtml: "&#90;ebra" },
      { ...template, titleHtml: "Apple" }
    ];
    rows.sort((a, b) =>
      compareHumanReviewRows(a, b, {
        sorts: [{ key: "title", direction: "asc" }]
      })
    );
    assert.deepEqual(
      rows.map((row) => row.titleHtml),
      ["Apple", "&#90;ebra"]
    );
  }));
