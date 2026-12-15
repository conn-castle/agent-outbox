import assert from "node:assert/strict";
import test from "node:test";

import {
  billingRuntimeConfig,
  checkoutIntervalFromRequest,
  createBillingPortalSessionForAccount,
  createCheckoutSessionForAccount as checkoutForAccount,
  handleStripeWebhookRequest,
  processStripeEventInTransaction,
  requiredBillingConfiguration,
  stripeEventCreatedAt,
  STRIPE_WEBHOOK_BODY_BYTE_LIMIT
} from "../src/server/billing.ts";
import { billingHumanSessionFromClerkUser } from "../src/server/billing-session.ts";
import { INPUT_REQUEST_BODY_BYTE_LIMIT } from "../src/server/request-body.ts";
import { queryResult } from "./helpers/fake-query.mjs";
import { withProcessEnv } from "./helpers/process-env.mjs";

const config = {
  secretKey: "sk_test_placeholder",
  webhookSecret: "whsec_placeholder",
  priceIds: {
    monthly: "price_test_paid_monthly",
    yearly: "price_test_paid_yearly"
  },
  portalConfigurationId: "bpc_test",
  publicAppBaseUrl: "https://app.example.test"
};

const checkoutContext = {
  requestId: "req-billing-checkout",
  correlationId: "corr-billing-checkout",
  route: "/api/billing/checkout",
  method: "POST"
};
const portalContext = {
  requestId: "req-billing-portal",
  correlationId: "corr-billing-portal",
  route: "/api/billing/portal",
  method: "POST"
};

const accountId = "00000000-0000-4000-8000-000000000701";
const userId = "00000000-0000-4000-8000-000000000702";
const billingEnvironmentNames = [
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PAID_MONTHLY_PRICE_ID",
  "STRIPE_PAID_YEARLY_PRICE_ID",
  "STRIPE_BILLING_PORTAL_CONFIGURATION_ID",
  "PUBLIC_APP_BASE_URL"
];

/**
 * Runs `callback` with only the given billing variables set.
 *
 * @param {Record<string, string>} values
 * @param {() => void} callback
 */
function withBillingEnv(values, callback) {
  return withProcessEnv(
    {
      ...Object.fromEntries(
        billingEnvironmentNames.map((name) => [name, undefined])
      ),
      ...values
    },
    callback
  );
}

// Parser and transport fixtures only. Concurrency, commit uncertainty and RLS
// are exercised against migrated PostgreSQL in billing-checkout-database.test.mjs.
/** @param {Parameters<typeof checkoutForAccount>[0]} input */
async function createCheckoutSessionForAccount(input) {
  let attempt = /** @type {any} */ (null);
  let session = /** @type {any} */ (null);
  const stripe = /** @type {any} */ (input.stripe);
  if (stripe?.checkout?.sessions && !stripe.checkout.sessions.retrieve) {
    const create = stripe.checkout.sessions.create;
    stripe.checkout.sessions.create = async (
      /** @type {any} */ parameters,
      /** @type {any} */ options
    ) => {
      const response = await create(parameters, options);
      session = {
        ...response,
        id: "cs_unit",
        status: "open",
        payment_status: "unpaid",
        client_reference_id: parameters.client_reference_id,
        metadata: parameters.metadata
      };
      return session;
    };
    stripe.checkout.sessions.retrieve = async () => session;
  }
  return checkoutForAccount({
    ...input,
    runCheckoutTransaction: async (callback) =>
      callback(
        /** @type {any} */ (
          async (/** @type {any} */ statement) => {
            if (/from public.agent_outbox_accounts/.test(statement.sql))
              return queryResult([
                {
                  ...input.account,
                  stripe_subscription_id: null,
                  stripe_subscription_status: null,
                  stripe_terminal_subscription_id: null
                }
              ]);
            if (
              /insert into public.agent_outbox_billing_checkout_attempts/.test(
                statement.sql
              )
            ) {
              const [
                account_id,
                attempt_id,
                billing_interval,
                parameters,
                stripe_api_version
              ] = statement.values;
              attempt = {
                account_id,
                attempt_id,
                billing_interval,
                creation_parameters: JSON.parse(parameters),
                stripe_api_version,
                created_at: new Date(),
                stripe_session_id: null,
                stripe_subscription_id: null
              };
              return queryResult([attempt]);
            }
            if (/set stripe_session_id =/.test(statement.sql)) {
              attempt.stripe_session_id = statement.values[2];
              return queryResult([]);
            }
            if (
              /from public.agent_outbox_billing_checkout_attempts/.test(
                statement.sql
              )
            )
              return queryResult(attempt ? [attempt] : []);
            throw new Error("Unexpected unit checkout statement");
          }
        )
      )
  });
}

// A consistent canonical account for parser/projection unit fixtures. Boundary
// tests below override absence; database tests prove conflict authorization.
/** @param {any} statement */
function referenceAccount(statement) {
  return /from public.agent_outbox_accounts[\s\S]*order by account_id for update/.test(
    statement.sql
  )
    ? queryResult([
        {
          account_id: accountId,
          stripe_customer_id: null,
          stripe_subscription_id: statement.values[2],
          stripe_subscription_status: "active",
          stripe_terminal_subscription_id: null
        }
      ])
    : null;
}

test("portal billing configuration requires the explicit Stripe portal configuration", () => {
  withBillingEnv(
    {
      STRIPE_SECRET_KEY: "sk_test_placeholder",
      PUBLIC_APP_BASE_URL: "https://app.example.test"
    },
    () => {
      assert.deepEqual(requiredBillingConfiguration("portal"), [
        "STRIPE_BILLING_PORTAL_CONFIGURATION_ID"
      ]);
      assert.deepEqual(billingRuntimeConfig("portal"), {
        ok: false,
        error: {
          status: 503,
          code: "temporary_unavailable",
          message:
            "Billing configuration is missing required variable names: STRIPE_BILLING_PORTAL_CONFIGURATION_ID."
        }
      });

      process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID = "bpc_test";
      assert.equal(billingRuntimeConfig("portal").ok, true);
    }
  );
});

test("checkout billing configuration requires both paid price ids", () => {
  withBillingEnv(
    {
      STRIPE_SECRET_KEY: "sk_test_placeholder",
      STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
      STRIPE_PAID_MONTHLY_PRICE_ID: "price_test_paid_monthly",
      STRIPE_BILLING_PORTAL_CONFIGURATION_ID: "bpc_test",
      PUBLIC_APP_BASE_URL: "https://app.example.test"
    },
    () => {
      assert.deepEqual(requiredBillingConfiguration("checkout"), [
        "STRIPE_PAID_YEARLY_PRICE_ID"
      ]);
      assert.deepEqual(billingRuntimeConfig("checkout"), {
        ok: false,
        error: {
          status: 503,
          code: "temporary_unavailable",
          message:
            "Billing configuration is missing required variable names: STRIPE_PAID_YEARLY_PRICE_ID."
        }
      });

      process.env.STRIPE_PAID_YEARLY_PRICE_ID = "price_test_paid_yearly";
      assert.deepEqual(billingRuntimeConfig("checkout"), {
        ok: true,
        data: config
      });
    }
  );
});

test("webhook billing configuration does not require the public app base URL", () => {
  withBillingEnv(
    {
      STRIPE_SECRET_KEY: "sk_test_placeholder",
      STRIPE_WEBHOOK_SECRET: "whsec_placeholder",
      PUBLIC_APP_BASE_URL: "file:///stale-irrelevant-value"
    },
    () => {
      assert.deepEqual(billingRuntimeConfig("webhook"), {
        ok: true,
        data: {
          secretKey: "sk_test_placeholder",
          webhookSecret: "whsec_placeholder",
          priceIds: { monthly: "", yearly: "" },
          portalConfigurationId: "",
          publicAppBaseUrl: ""
        }
      });
    }
  );
});

test("billing configuration rejects a non-origin public app URL", () => {
  withBillingEnv(
    {
      STRIPE_SECRET_KEY: "sk_test_placeholder",
      STRIPE_PAID_MONTHLY_PRICE_ID: "price_test_paid_monthly",
      STRIPE_PAID_YEARLY_PRICE_ID: "price_test_paid_yearly",
      PUBLIC_APP_BASE_URL: "file:///tmp/agent-outbox"
    },
    () => {
      assert.deepEqual(billingRuntimeConfig("checkout"), {
        ok: false,
        error: {
          status: 503,
          code: "temporary_unavailable",
          message:
            "Billing configuration has invalid PUBLIC_APP_BASE_URL; expected an absolute HTTP(S) origin."
        }
      });
    }
  );
});

test("billing API session returns a JSON-envelope auth error when signed out", async () => {
  let resolveCalls = 0;
  const result = await billingHumanSessionFromClerkUser({
    context: {
      requestId: "req-billing-session",
      correlationId: "corr-billing-session",
      route: "/api/billing/checkout",
      method: "POST",
      startedAtMs: Date.now()
    },
    flow: "checkout",
    clerkUserId: null,
    runHumanTransaction: /** @type {any} */ (
      async () => {
        resolveCalls += 1;
        throw new Error(
          "runHumanTransaction should not run without a Clerk user."
        );
      }
    )
  });

  assert.deepEqual(result, {
    ok: false,
    error: {
      status: 401,
      code: "authentication_required",
      message: "Authentication is required to manage billing."
    }
  });
  assert.equal(resolveCalls, 0);
});

test("billing API session forwards route context and preserves reported errors", async () => {
  const startedAtMs = Date.now();
  const result = await billingHumanSessionFromClerkUser({
    context: {
      requestId: "req-billing-session",
      correlationId: "corr-billing-session",
      route: "/api/billing/portal",
      method: "POST",
      startedAtMs
    },
    flow: "portal",
    clerkUserId: "user_billing_session",
    runHumanTransaction: /** @type {any} */ (
      async (/** @type {any} */ input) => {
        assert.deepEqual(input, {
          clerkUserId: "user_billing_session",
          requestId: "req-billing-session",
          errorId: "corr-billing-session",
          route: "/api/billing/portal",
          method: "POST",
          startedAtMs
        });
        return {
          ok: false,
          status: 503,
          code: "temporary_unavailable",
          message: "Human account session is temporarily unavailable.",
          errorId: "corr-billing-session",
          reported: true
        };
      }
    )
  });

  assert.deepEqual(result, {
    ok: false,
    error: {
      status: 503,
      code: "temporary_unavailable",
      message: "Human account session is temporarily unavailable.",
      errorId: "corr-billing-session",
      reported: true
    }
  });
});

test("billing API session returns the account row resolved inside the transaction", async () => {
  const account = {
    account_id: accountId,
    tier: "hosted_free",
    billing_status: "not_applicable",
    stripe_customer_id: null
  };
  /** @type {any[]} */
  const lookupStatements = [];
  const result = await billingHumanSessionFromClerkUser({
    context: {
      requestId: "req-billing-account",
      correlationId: "corr-billing-account",
      route: "/api/billing/checkout",
      method: "POST",
      startedAtMs: Date.now()
    },
    flow: "checkout",
    clerkUserId: "user_billing_account",
    runHumanTransaction: /** @type {any} */ (
      async (/** @type {any} */ _input, /** @type {any} */ callback) => {
        const data = await callback(
          async (/** @type {any} */ statement) => {
            lookupStatements.push(statement);
            return queryResult([account]);
          },
          { accountId }
        );
        return { ok: true, session: {}, data };
      }
    )
  });

  assert.equal(result.ok, true);
  if (!result.ok) assert.fail("expected authenticated billing account");
  assert.deepEqual(result.data.account, account);
  assert.equal(typeof result.data.runCheckoutTransaction, "function");
  // The callback must actually run the account lookup keyed by the session's
  // account id, not synthesize the account from outside the transaction.
  assert.equal(lookupStatements.length, 1);
  assert.match(lookupStatements[0].sql, /from public\.agent_outbox_accounts/);
  assert.deepEqual(lookupStatements[0].values, [accountId]);
});

test("billing API session reports an unavailable account when the lookup returns no row", async () => {
  const result = await billingHumanSessionFromClerkUser({
    context: {
      requestId: "req-billing-account-missing",
      correlationId: "corr-billing-account-missing",
      route: "/api/billing/checkout",
      method: "POST",
      startedAtMs: Date.now()
    },
    flow: "checkout",
    clerkUserId: "user_billing_account_missing",
    runHumanTransaction: /** @type {any} */ (
      async (/** @type {any} */ _input, /** @type {any} */ callback) => {
        const data = await callback(async () => queryResult([]), { accountId });
        return { ok: true, session: {}, data };
      }
    )
  });

  assert.deepEqual(result, {
    ok: false,
    error: {
      status: 503,
      code: "temporary_unavailable",
      message: "Billing account is unavailable."
    }
  });
});

test("checkout interval request parsing rejects malformed or unsupported bodies", async () => {
  const invalidRequests = [
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST"
      }),
      status: 400,
      code: "invalid_json"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: "{"
      }),
      status: 400,
      code: "invalid_json"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: "null"
      }),
      status: 400,
      code: "invalid_request"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: "[]"
      }),
      status: 400,
      code: "invalid_request"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify("monthly")
      }),
      status: 400,
      code: "invalid_request"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ interval: "weekly" })
      }),
      status: 400,
      code: "invalid_request"
    },
    {
      request: new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({
          padding: "x".repeat(INPUT_REQUEST_BODY_BYTE_LIMIT)
        })
      }),
      status: 413,
      code: "request_too_large"
    }
  ];

  for (const { request, status, code } of invalidRequests) {
    const result = await checkoutIntervalFromRequest(request);
    assert.equal(result.ok, false);
    if (result.ok) {
      assert.fail("expected checkout interval validation failure");
    }
    assert.equal(result.error.status, status);
    assert.equal(result.error.code, code);
    assert.doesNotMatch(JSON.stringify(result), /price_test|sk_test|whsec/);
  }

  assert.deepEqual(
    await checkoutIntervalFromRequest(
      new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ interval: "monthly" })
      })
    ),
    { ok: true, data: "monthly" }
  );
  assert.deepEqual(
    await checkoutIntervalFromRequest(
      new Request("https://app.example.test/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ interval: "yearly" })
      })
    ),
    { ok: true, data: "yearly" }
  );
});

test("monthly checkout creates an account-scoped subscription session without exposing Stripe ids", async () => {
  const calls = {
    checkoutInputs: /** @type {any[]} */ ([])
  };
  const stripe = /** @type {any} */ ({
    checkout: {
      sessions: {
        /** @param {any} input */
        async create(input) {
          calls.checkoutInputs.push(input);
          return { url: "https://checkout.stripe.test/session" };
        }
      }
    },
    billingPortal: { sessions: { async create() {} } },
    webhooks: { constructEvent() {} }
  });

  const result = await createCheckoutSessionForAccount({
    account: {
      account_id: accountId,
      tier: "hosted_free",
      billing_status: "not_applicable",
      stripe_customer_id: null
    },
    context: checkoutContext,
    interval: "monthly",
    config,
    stripe
  });

  assert.deepEqual(result, {
    ok: true,
    data: { url: "https://checkout.stripe.test/session" }
  });
  assert.equal(calls.checkoutInputs.length, 1);
  assert.deepEqual(calls.checkoutInputs[0], {
    mode: "subscription",
    client_reference_id: accountId,
    line_items: [{ price: "price_test_paid_monthly", quantity: 1 }],
    success_url: "https://app.example.test/upgrade?checkout=success",
    cancel_url: "https://app.example.test/upgrade?checkout=cancelled",
    metadata: {
      account_id: accountId,
      billing_attempt_id: calls.checkoutInputs[0].metadata.billing_attempt_id
    },
    subscription_data: {
      metadata: {
        account_id: accountId,
        billing_attempt_id: calls.checkoutInputs[0].metadata.billing_attempt_id
      }
    }
  });
  assert.doesNotMatch(JSON.stringify(result), /cus_|sub_|sk_test|whsec/);
});

test("default Stripe checkout client uses fetch transport for Worker compatibility", async () => {
  const previousFetch = globalThis.fetch;
  const fetchCalls = /** @type {{ url: string; init?: RequestInit }[]} */ ([]);
  globalThis.fetch = /** @type {typeof fetch} */ (
    async (url, init) => {
      fetchCalls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          id: "cs_test_worker_transport",
          object: "checkout.session",
          status: "open",
          payment_status: "unpaid",
          client_reference_id: accountId,
          metadata: Object.fromEntries(
            [...new URLSearchParams(String(fetchCalls[0].init?.body))]
              .filter(([name]) => name.startsWith("metadata["))
              .map(([name, value]) => [name.slice(9, -1), value])
          ),
          url: "https://checkout.stripe.com/c/pay/cs_test_worker_transport"
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "request-id": "req_worker_transport"
          }
        }
      );
    }
  );

  try {
    const result = await createCheckoutSessionForAccount({
      account: {
        account_id: accountId,
        tier: "hosted_free",
        billing_status: "not_applicable",
        stripe_customer_id: null
      },
      context: checkoutContext,
      interval: "monthly",
      config
    });

    assert.deepEqual(result, {
      ok: true,
      data: {
        url: "https://checkout.stripe.com/c/pay/cs_test_worker_transport"
      }
    });
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1].init?.method, "GET");
    const headers = new Headers(fetchCalls[0].init?.headers);
    assert.ok(headers.get("idempotency-key"));
    assert.equal(headers.get("stripe-version"), "2026-08-26.dahlia");
    assert.equal(
      fetchCalls[0].url,
      "https://api.stripe.com/v1/checkout/sessions"
    );
    assert.equal(fetchCalls[0].init?.method, "POST");
    assert.equal(
      new URLSearchParams(String(fetchCalls[0].init?.body)).get(
        "line_items[0][price]"
      ),
      "price_test_paid_monthly"
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("yearly checkout uses the yearly Stripe price id", async () => {
  const checkoutInputs = /** @type {any[]} */ ([]);
  const result = await createCheckoutSessionForAccount({
    account: {
      account_id: accountId,
      tier: "hosted_free",
      billing_status: "not_applicable",
      stripe_customer_id: null
    },
    context: checkoutContext,
    interval: "yearly",
    config,
    stripe: /** @type {any} */ ({
      checkout: {
        sessions: {
          /** @param {any} input */
          async create(input) {
            checkoutInputs.push(input);
            return { url: "https://checkout.stripe.test/yearly-session" };
          }
        }
      },
      billingPortal: { sessions: { async create() {} } },
      webhooks: { constructEvent() {} }
    })
  });

  assert.deepEqual(result, {
    ok: true,
    data: { url: "https://checkout.stripe.test/yearly-session" }
  });
  assert.equal(checkoutInputs.length, 1);
  assert.deepEqual(checkoutInputs[0].line_items, [
    { price: "price_test_paid_yearly", quantity: 1 }
  ]);
});

test("checkout rejects missing or unsupported intervals before billing work", async () => {
  const invalidIntervals = [undefined, null, "", "weekly"];

  for (const interval of invalidIntervals) {
    const result = await createCheckoutSessionForAccount({
      account: {
        account_id: accountId,
        tier: "hosted_free",
        billing_status: "not_applicable",
        stripe_customer_id: null
      },
      context: checkoutContext,
      interval,
      config,
      stripe: /** @type {any} */ ({
        checkout: {
          sessions: {
            async create() {
              throw new Error("checkout should not be created");
            }
          }
        },
        billingPortal: { sessions: { async create() {} } },
        webhooks: { constructEvent() {} }
      })
    });

    assert.equal(result.ok, false);
    if (result.ok) {
      assert.fail("expected checkout interval validation failure");
    }
    assert.equal(result.error.status, 400);
    assert.equal(result.error.code, "invalid_request");
  }
});

test("checkout rejects live billing accounts before creating another subscription", async () => {
  const checkoutInputs = /** @type {any[]} */ ([]);
  const result = await createCheckoutSessionForAccount({
    account: {
      account_id: accountId,
      tier: "hosted_paid",
      billing_status: "active",
      stripe_customer_id: "cus_test"
    },
    context: checkoutContext,
    interval: "monthly",
    config,
    stripe: /** @type {any} */ ({
      checkout: {
        sessions: {
          /** @param {any} input */
          async create(input) {
            checkoutInputs.push(input);
            return { url: "https://checkout.stripe.test/session" };
          }
        }
      },
      billingPortal: { sessions: { async create() {} } },
      webhooks: { constructEvent() {} }
    })
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    assert.fail("expected live billing checkout rejection");
  }
  assert.equal(result.error.status, 400);
  assert.equal(
    result.error.message,
    "Active billing accounts must use the billing portal."
  );
  assert.equal(checkoutInputs.length, 0);
});

test("billing portal requires an existing Stripe customer", async () => {
  const result = await createBillingPortalSessionForAccount({
    account: {
      account_id: accountId,
      tier: "hosted_free",
      billing_status: "not_applicable",
      stripe_customer_id: null
    },
    context: portalContext,
    config,
    stripe: /** @type {any} */ ({
      checkout: { sessions: { async create() {} } },
      billingPortal: { sessions: { async create() {} } },
      webhooks: { constructEvent() {} }
    })
  });

  assert.equal(result.ok, false);
  if (result.ok) {
    assert.fail("expected portal precondition failure");
  }
  assert.equal(result.error.status, 400);
  assert.equal(result.error.code, "invalid_request");
});

test("billing portal creates an account-scoped session with configured portal policy", async () => {
  const calls = {
    portalInputs: /** @type {any[]} */ ([])
  };
  const result = await createBillingPortalSessionForAccount({
    account: {
      account_id: accountId,
      tier: "hosted_paid",
      billing_status: "active",
      stripe_customer_id: "cus_test"
    },
    context: portalContext,
    config,
    stripe: /** @type {any} */ ({
      checkout: { sessions: { async create() {} } },
      billingPortal: {
        sessions: {
          /** @param {any} input */
          async create(input) {
            calls.portalInputs.push(input);
            return { url: "https://billing.stripe.test/session" };
          }
        }
      },
      webhooks: { constructEvent() {} }
    })
  });

  assert.deepEqual(result, {
    ok: true,
    data: { url: "https://billing.stripe.test/session" }
  });
  assert.deepEqual(calls.portalInputs, [
    {
      customer: "cus_test",
      return_url: "https://app.example.test/upgrade",
      configuration: "bpc_test"
    }
  ]);
  assert.doesNotMatch(JSON.stringify(result), /cus_|bpc_|sk_test|whsec/);
});

test("webhook verifies the raw Stripe signature and records idempotent processing", async () => {
  const event = {
    id: "evt_checkout_completed",
    created: 1783209600,
    type: "checkout.session.completed",
    data: {
      object: {
        client_reference_id: accountId,
        customer: "cus_test",
        subscription: "sub_test",
        metadata: { account_id: accountId }
      }
    }
  };
  const calls = {
    construct: /** @type {any[]} */ ([]),
    contexts: /** @type {any[]} */ ([]),
    statements: /** @type {any[]} */ ([])
  };
  const stripe = /** @type {any} */ ({
    checkout: { sessions: { async create() {} } },
    billingPortal: { sessions: { async create() {} } },
    webhooks: {
      /**
       * @param {any} payload
       * @param {any} signature
       * @param {any} secret
       */
      constructEvent(payload, signature, secret) {
        calls.construct.push({ payload, signature, secret });
        return event;
      }
    }
  });
  const request = new Request("https://app.example.test/api/billing/webhook", {
    method: "POST",
    headers: { "stripe-signature": "signed" },
    body: '{"id":"evt_checkout_completed"}'
  });

  const result = await handleStripeWebhookRequest(
    request,
    { requestId: "req-webhook", correlationId: "corr-webhook" },
    {
      connectionString: "postgresql://billing-test",
      config,
      stripe,
      async runTransaction(connectionString, context, callback) {
        assert.equal(connectionString, "postgresql://billing-test");
        calls.contexts.push(context);
        return callback(
          /** @type {any} */ (
            async (/** @type {any} */ statement) => {
              calls.statements.push(statement);
              const reference = referenceAccount(statement);
              if (reference) return reference;
              if (
                /insert into public\.agent_outbox_stripe_webhook_events/.test(
                  statement.sql
                )
              ) {
                return queryResult([
                  {
                    stripe_event_id: "evt_checkout_completed",
                    stripe_receipt_order: "1"
                  }
                ]);
              }
              if (
                /returning account_id::text as account_id/.test(statement.sql)
              ) {
                return queryResult([{ account_id: accountId }]);
              }
              return queryResult([]);
            }
          )
        );
      }
    }
  );

  assert.deepEqual(result, { ok: true, data: { processed: true } });
  assert.deepEqual(calls.construct, [
    {
      payload: Buffer.from('{"id":"evt_checkout_completed"}'),
      signature: "signed",
      secret: "whsec_placeholder"
    }
  ]);
  assert.deepEqual(calls.contexts, [
    { requestId: "req-webhook", authSurface: "control_plane" }
  ]);
  assert.equal(calls.statements.length, 5);
  assert.match(
    calls.statements[0].sql,
    /insert into public\.agent_outbox_stripe_webhook_events/
  );
  assert.match(calls.statements[3].sql, /update public\.agent_outbox_accounts/);
  assert.match(
    calls.statements[3].sql,
    /stripe_last_event_created_at = \$7[\s\S]*stripe_last_event_receipt_order = \$8[\s\S]*stripe_last_event_created_at < \$7[\s\S]*stripe_last_event_created_at = \$7[\s\S]*stripe_last_event_receipt_order <= \$8/
  );
  assert.deepEqual(calls.statements[3].values, [
    accountId,
    "cus_test",
    "sub_test",
    null,
    "checkout_completed",
    null,
    "2026-07-05T00:00:00.000Z",
    "1"
  ]);
  assert.match(
    calls.statements[4].sql,
    /update public\.agent_outbox_stripe_webhook_events[\s\S]*set account_id = \$2/
  );
  assert.deepEqual(calls.statements[4].values, [
    "evt_checkout_completed",
    accountId
  ]);
});

test("webhook rejects declared and streamed bodies over the raw-byte cap", async () => {
  const logs = await captureBillingLogs(async () => {
    let constructCalls = 0;
    const stripe = /** @type {any} */ ({
      checkout: { sessions: { async create() {} } },
      billingPortal: { sessions: { async create() {} } },
      webhooks: {
        constructEvent() {
          constructCalls += 1;
        }
      }
    });
    const context = {
      requestId: "req-webhook-large",
      correlationId: "corr-webhook-large"
    };
    const expected = {
      ok: false,
      error: {
        status: 413,
        code: "request_too_large",
        message: "Stripe webhook request body exceeds the 1048576-byte cap."
      }
    };

    const declared = new Request(
      "https://app.example.test/api/billing/webhook",
      {
        method: "POST",
        headers: {
          "stripe-signature": "signed",
          "content-length": String(STRIPE_WEBHOOK_BODY_BYTE_LIMIT + 1)
        },
        body: "{}"
      }
    );
    assert.deepEqual(
      await handleStripeWebhookRequest(declared, context, {
        connectionString: "postgresql://billing-test",
        config,
        stripe
      }),
      expected
    );

    const chunk = new Uint8Array(STRIPE_WEBHOOK_BODY_BYTE_LIMIT / 2 + 1);
    const streamedInit = {
      method: "POST",
      headers: { "stripe-signature": "signed" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(chunk);
          controller.enqueue(chunk);
          controller.close();
        }
      }),
      duplex: "half"
    };
    const streamed = new Request(
      "https://app.example.test/api/billing/webhook",
      streamedInit
    );
    assert.deepEqual(
      await handleStripeWebhookRequest(streamed, context, {
        connectionString: "postgresql://billing-test",
        config,
        stripe
      }),
      expected
    );
    assert.equal(constructCalls, 0);
  });
  assert.equal(logs.length, 2);
  for (const log of logs) {
    assert.equal(log.level, "warn");
    assert.equal(log.operation, "stripe_webhook_request_too_large");
    assert.equal(log.status_code, 413);
    assert.equal(log.error_id, "corr-webhook-large");
    assert.equal(log.request_id, "req-webhook-large");
    assert.equal(
      log.message,
      "Stripe webhook request body exceeds the size limit."
    );
  }
});

test("webhook replay stops before applying the event a second time", async () => {
  const statements = /** @type {any[]} */ ([]);
  const processed = await processStripeEventInTransaction(
    /** @type {any} */ (
      async (/** @type {any} */ statement) => {
        statements.push(statement);
        const reference = referenceAccount(statement);
        if (reference) return reference;
        return queryResult([]);
      }
    ),
    /** @type {any} */ ({
      id: "evt_replayed",
      created: 1783209600,
      type: "checkout.session.completed",
      data: { object: { client_reference_id: accountId } }
    })
  );

  assert.deepEqual(processed, { status: "duplicate" });
  assert.equal(statements.length, 1);
});

test("webhook warns for array-shaped Stripe event objects without updating accounts", async () => {
  const arrayLikeSubscription = Object.assign([], {
    id: "sub_array",
    customer: "cus_array",
    status: "active",
    items: { data: [{ price: { id: "price_test_paid_monthly" } }] }
  });
  const { result, logs, statements } = await webhookOutcome({
    type: "customer.subscription.updated",
    object: arrayLikeSubscription
  });
  assert.deepEqual(result, { ok: true, data: { processed: true } });
  assertUnappliedWarning(
    logs,
    "customer.subscription.updated",
    "invalid_object",
    null
  );
  assert.equal(statements.length, 1);
  assert.match(
    statements[0].sql,
    /insert into public\.agent_outbox_stripe_webhook_events/
  );
});

test("subscription webhooks can update an account from Stripe metadata before checkout completion", async () => {
  const statements = /** @type {any[]} */ ([]);
  const event = {
    id: "evt_subscription_before_checkout",
    created: 1783209600,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_before_checkout",
        customer: "cus_before_checkout",
        status: "active",
        metadata: { account_id: accountId },
        items: {
          data: [
            {
              current_period_end: 1783555200,
              price: { id: "price_test_paid_monthly" }
            }
          ]
        }
      }
    }
  };

  await processStripeEventInTransaction(
    /** @type {any} */ (
      async (/** @type {any} */ statement) => {
        statements.push(statement);
        const reference = referenceAccount(statement);
        if (reference) return reference;
        if (
          /insert into public\.agent_outbox_stripe_webhook_events/.test(
            statement.sql
          )
        ) {
          return queryResult([
            {
              stripe_event_id: statement.values[0],
              stripe_receipt_order: "1"
            }
          ]);
        }
        if (/update public\.agent_outbox_accounts/.test(statement.sql)) {
          assert.match(statement.sql, /account_id = \$8::uuid/);
          assert.equal(statement.values[7], accountId);
          return queryResult([{ account_id: accountId }]);
        }
        return queryResult([]);
      }
    ),
    /** @type {any} */ (event)
  );

  const update = statements.find((statement) =>
    /update public\.agent_outbox_accounts/.test(statement.sql)
  );
  assert.deepEqual(update.values, [
    "sub_before_checkout",
    "cus_before_checkout",
    "price_test_paid_monthly",
    "active",
    "active",
    null,
    "2026-07-09T00:00:00.000Z",
    accountId,
    "2026-07-05T00:00:00.000Z",
    "1"
  ]);
  assert.deepEqual(statements.at(-1).values, [
    "evt_subscription_before_checkout",
    accountId
  ]);
});

test("subscription and failed-payment events update grace state without raw payload storage", async () => {
  const statements = /** @type {any[]} */ ([]);
  const subscriptionEvent = {
    id: "evt_subscription_updated",
    created: 1783209600,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_test",
        customer: "cus_test",
        status: "active",
        cancel_at_period_end: true,
        items: {
          data: [
            {
              current_period_end: 1783900800,
              price: { id: "price_test_paid_monthly" }
            },
            {
              current_period_end: 1783555200,
              price: { id: "price_test_paid_yearly" }
            }
          ]
        }
      }
    }
  };
  const failedPaymentEvent = {
    id: "evt_invoice_failed",
    created: 1783296000,
    type: "invoice.payment_failed",
    data: {
      object: {
        customer: "cus_test",
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: "sub_test" }
        }
      }
    }
  };

  await processStripeEventInTransaction(
    fakeTransitionQuery(statements),
    /** @type {any} */ (subscriptionEvent)
  );
  await processStripeEventInTransaction(
    fakeTransitionQuery(statements),
    /** @type {any} */ (failedPaymentEvent)
  );

  const updateStatements = statements.filter((statement) =>
    /update public\.agent_outbox_accounts/.test(statement.sql)
  );
  assert.deepEqual(updateStatements[0].values, [
    "sub_test",
    "cus_test",
    "price_test_paid_monthly",
    "active",
    "grace",
    "2026-07-09T00:00:00.000Z",
    "2026-07-09T00:00:00.000Z",
    accountId,
    "2026-07-05T00:00:00.000Z",
    "1"
  ]);
  assert.deepEqual(updateStatements[1].values, [
    "sub_test",
    "cus_test",
    null,
    "payment_failed",
    "past_due",
    "2026-07-13T00:00:00.000Z",
    null,
    accountId,
    "2026-07-06T00:00:00.000Z",
    "1"
  ]);
  assert.doesNotMatch(
    JSON.stringify(statements),
    /request_body|raw|card|email|cus_test@example/i
  );
});

test("pre-basil subscription and invoice payloads still update grace state", async () => {
  const statements = /** @type {any[]} */ ([]);

  await processStripeEventInTransaction(
    fakeTransitionQuery(statements),
    /** @type {any} */ ({
      id: "evt_legacy_subscription_updated",
      created: 1783209600,
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_test",
          customer: "cus_test",
          status: "active",
          cancel_at_period_end: true,
          current_period_end: 1783555200,
          items: {
            data: [{ price: { id: "price_test_paid_monthly" } }]
          }
        }
      }
    })
  );
  await processStripeEventInTransaction(
    fakeTransitionQuery(statements),
    /** @type {any} */ ({
      id: "evt_legacy_invoice_failed",
      created: 1783296000,
      type: "invoice.payment_failed",
      data: { object: { subscription: "sub_test", customer: "cus_test" } }
    })
  );

  const updateStatements = statements.filter((statement) =>
    /update public\.agent_outbox_accounts/.test(statement.sql)
  );
  assert.equal(updateStatements.length, 2);
  assert.deepEqual(updateStatements[0].values.slice(4, 7), [
    "grace",
    "2026-07-09T00:00:00.000Z",
    "2026-07-09T00:00:00.000Z"
  ]);
  assert.deepEqual(updateStatements[1].values.slice(0, 6), [
    "sub_test",
    "cus_test",
    null,
    "payment_failed",
    "past_due",
    "2026-07-13T00:00:00.000Z"
  ]);
});

test("cancel-at-period-end subscriptions without a period end fail instead of guessing grace", async () => {
  const statements = /** @type {any[]} */ ([]);

  await assert.rejects(
    () =>
      processStripeEventInTransaction(
        fakeTransitionQuery(statements),
        /** @type {any} */ ({
          id: "evt_subscription_without_period",
          created: 1783209600,
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_test",
              customer: "cus_test",
              status: "active",
              cancel_at_period_end: true,
              items: {
                data: [{ price: { id: "price_test_paid_monthly" } }]
              }
            }
          }
        })
      ),
    /no current period end/
  );
  assert.equal(
    statements.some((statement) =>
      /update public\.agent_outbox_accounts/.test(statement.sql)
    ),
    false
  );
});

test("webhook ordering timestamps reject invalid metadata before ledger insertion", async () => {
  for (const created of [
    undefined,
    null,
    "1783209600",
    1783209600.5,
    Number.NaN,
    -1,
    8_640_000_000_001
  ]) {
    const statements = /** @type {any[]} */ ([]);
    await assert.rejects(
      () =>
        processStripeEventInTransaction(
          /** @type {any} */ (
            async (/** @type {any} */ statement) => {
              statements.push(statement);
              const reference = referenceAccount(statement);
              if (reference) return reference;
              return queryResult([{ stripe_event_id: "evt_invalid_created" }]);
            }
          ),
          /** @type {any} */ ({
            id: "evt_invalid_created",
            created,
            type: "test.ignored",
            data: { object: {} }
          })
        ),
      /Stripe event created timestamp/
    );
    assert.equal(statements.length, 0);
  }

  assert.equal(
    stripeEventCreatedAt(/** @type {any} */ ({ created: 0 })).toISOString(),
    "1970-01-01T00:00:00.000Z"
  );
});

test("webhook returns a retry-visible 503 for invalid ordering metadata without claiming the event", async () => {
  const statements = /** @type {any[]} */ ([]);
  const result = await handleStripeWebhookRequest(
    new Request("https://app.example.test/api/billing/webhook", {
      method: "POST",
      headers: { "stripe-signature": "signed" },
      body: '{"id":"evt_invalid_created"}'
    }),
    {
      requestId: "req-webhook-invalid-created",
      correlationId: "corr-webhook-invalid-created",
      route: "/api/billing/webhook",
      method: "POST",
      startedAtMs: Date.now()
    },
    {
      connectionString: "postgresql://billing-test",
      config,
      stripe: /** @type {any} */ ({
        checkout: { sessions: { async create() {} } },
        billingPortal: { sessions: { async create() {} } },
        webhooks: {
          constructEvent() {
            return {
              id: "evt_invalid_created",
              created: "1783209600",
              type: "test.ignored",
              data: { object: {} }
            };
          }
        }
      }),
      async runTransaction(_connectionString, _context, callback) {
        return callback(
          /** @type {any} */ (
            async (/** @type {any} */ statement) => {
              statements.push(statement);
              const reference = referenceAccount(statement);
              if (reference) return reference;
              return queryResult([]);
            }
          )
        );
      }
    }
  );

  assert.deepEqual(result, {
    ok: false,
    error: {
      status: 503,
      code: "temporary_unavailable",
      message: "Stripe webhook processing is temporarily unavailable.",
      errorId: "corr-webhook-invalid-created",
      reported: true
    }
  });
  assert.equal(statements.length, 0);
});

test("account projection updates carry ordering timestamps and receipt-order tie-breakers", async () => {
  const statements = /** @type {any[]} */ ([]);
  let receiptOrder = 0;
  const query = async (/** @type {any} */ statement) => {
    statements.push(statement);
    const reference = referenceAccount(statement);
    if (reference) return reference;
    if (
      /insert into public\.agent_outbox_stripe_webhook_events/.test(
        statement.sql
      )
    ) {
      receiptOrder += 1;
      return queryResult([
        {
          stripe_event_id: statement.values[0],
          stripe_receipt_order: String(receiptOrder)
        }
      ]);
    }
    return queryResult([]);
  };
  const newer = /** @type {any} */ ({
    id: "evt_newer_subscription",
    created: 1783296000,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_ordering",
        customer: "cus_ordering",
        status: "active",
        items: { data: [] }
      }
    }
  });
  const older = /** @type {any} */ ({
    ...newer,
    id: "evt_older_subscription",
    created: 1783209600,
    data: { object: { ...newer.data.object, status: "canceled" } }
  });
  const equal = /** @type {any} */ ({
    ...newer,
    id: "evt_equal_subscription",
    data: { object: { ...newer.data.object, status: "past_due" } }
  });

  for (const event of [newer, older, equal]) {
    await processStripeEventInTransaction(/** @type {any} */ (query), event);
  }

  const updates = statements.filter((statement) =>
    /update public\.agent_outbox_accounts/.test(statement.sql)
  );
  assert.equal(updates.length, 3);
  for (const update of updates) {
    assert.match(
      update.sql,
      /where account_id = \$8::uuid[\s\S]*stripe_last_event_created_at < \$9[\s\S]*stripe_last_event_created_at = \$9[\s\S]*stripe_last_event_receipt_order <= \$10/
    );
    assert.match(update.sql, /stripe_last_event_created_at = \$9/);
    assert.match(update.sql, /stripe_last_event_receipt_order = \$10/);
  }
  assert.deepEqual(
    updates.map((statement) => statement.values.at(-2)),
    [
      "2026-07-06T00:00:00.000Z",
      "2026-07-05T00:00:00.000Z",
      "2026-07-06T00:00:00.000Z"
    ]
  );
  assert.deepEqual(
    updates.map((statement) => statement.values.at(-1)),
    ["1", "2", "3"]
  );
});

test("webhook writer remains compatible until the ordering expand migration is applied", async () => {
  const statements = /** @type {any[]} */ ([]);
  const processed = await processStripeEventInTransaction(
    /** @type {any} */ (
      async (/** @type {any} */ statement) => {
        statements.push(statement);
        const reference = referenceAccount(statement);
        if (reference) return reference;
        if (
          /insert into public\.agent_outbox_stripe_webhook_events/.test(
            statement.sql
          )
        ) {
          return queryResult([
            {
              stripe_event_id: statement.values[0],
              stripe_receipt_order: null
            }
          ]);
        }
        if (/update public\.agent_outbox_accounts/.test(statement.sql)) {
          return queryResult([{ account_id: accountId }]);
        }
        return queryResult([]);
      }
    ),
    /** @type {any} */ ({
      id: "evt_pre_ordering_migration",
      created: 1783209600,
      type: "checkout.session.completed",
      data: {
        object: {
          client_reference_id: accountId,
          customer: "cus_pre_migration",
          subscription: "sub_pre_migration"
        }
      }
    })
  );

  assert.deepEqual(processed, { status: "applied", accountId });
  const update = statements.find((statement) =>
    /update public\.agent_outbox_accounts/.test(statement.sql)
  );
  assert.ok(update);
  assert.doesNotMatch(update.sql, /stripe_last_event_created_at/);
  assert.deepEqual(update.values, [
    accountId,
    "cus_pre_migration",
    "sub_pre_migration",
    null,
    "checkout_completed",
    null
  ]);
});

/**
 * @param {any[]} statements
 * @returns {any}
 */
function fakeTransitionQuery(statements) {
  return async (/** @type {any} */ statement) => {
    statements.push(statement);
    const reference = referenceAccount(statement);
    if (reference) return reference;
    if (
      /insert into public\.agent_outbox_stripe_webhook_events/.test(
        statement.sql
      )
    ) {
      return queryResult([
        {
          stripe_event_id: statement.values[0],
          stripe_receipt_order: "1"
        }
      ]);
    }
    if (/returning account_id::text as account_id/.test(statement.sql)) {
      return queryResult([{ account_id: accountId }]);
    }
    return queryResult([]);
  };
}

const webhookContext = {
  requestId: "req-webhook-outcome",
  correlationId: "corr-webhook-outcome",
  route: "/api/billing/webhook",
  method: "POST",
  startedAtMs: Date.now()
};

/**
 * @param {(logs: any[]) => Promise<void>} callback
 * @returns {Promise<any[]>}
 */
async function captureBillingLogs(callback) {
  const logs = /** @type {any[]} */ ([]);
  const originals = {
    warn: console.warn,
    error: console.error,
    log: console.log
  };
  const capture = (/** @type {string} */ line) => logs.push(JSON.parse(line));
  console.warn = capture;
  console.error = capture;
  console.log = capture;
  try {
    await callback(logs);
  } finally {
    Object.assign(console, originals);
  }
  return logs;
}

/**
 * @param {{ type: string, object?: any, updated?: boolean, matched?: boolean, duplicate?: boolean, failCommit?: boolean }} input
 * @returns {Promise<{ result: Awaited<ReturnType<typeof handleStripeWebhookRequest>> | undefined, logs: any[], statements: any[] }>}
 */
async function webhookOutcome(input) {
  const statements = /** @type {any[]} */ ([]);
  let result;
  const logs = await captureBillingLogs(async (logsDuringTransaction) => {
    result = await handleStripeWebhookRequest(
      new Request("https://app.example.test/api/billing/webhook", {
        method: "POST",
        headers: { "stripe-signature": "signed" },
        body: "{}"
      }),
      webhookContext,
      {
        connectionString: "postgresql://billing-test",
        config,
        stripe: /** @type {any} */ ({
          webhooks: {
            constructEvent() {
              return {
                id: "evt_private_payload",
                created: 1783209600,
                type: input.type,
                data: { object: input.object }
              };
            }
          }
        }),
        async runTransaction(_connectionString, context, callback) {
          assert.equal(context.authSurface, "control_plane");
          const outcome = await callback(
            /** @type {any} */ (
              async (/** @type {any} */ statement) => {
                statements.push(statement);
                const reference = referenceAccount(statement);
                if (reference)
                  return input.updated || input.matched
                    ? reference
                    : queryResult([]);
                if (
                  /insert into public\.agent_outbox_stripe_webhook_events/.test(
                    statement.sql
                  )
                ) {
                  return queryResult(
                    input.duplicate
                      ? []
                      : [
                          {
                            stripe_event_id: "evt_private_payload",
                            stripe_receipt_order: "1"
                          }
                        ]
                  );
                }
                if (
                  /update public\.agent_outbox_accounts/.test(statement.sql)
                ) {
                  return queryResult(
                    input.updated
                      ? [{ account_id: accountId }]
                      : input.matched
                        ? [{ account_id: null }]
                        : []
                  );
                }
                if (
                  /from public.agent_outbox_billing_checkout_attempts/.test(
                    statement.sql
                  )
                )
                  return queryResult([]);
                assert.match(
                  statement.sql,
                  /update public\.agent_outbox_stripe_webhook_events/
                );
                return queryResult([]);
              }
            )
          );
          // An outcome must never emit a warning before the transaction commits.
          assert.equal(logsDuringTransaction.length, 0);
          if (input.failCommit) throw new Error("forced commit failure");
          return outcome;
        }
      }
    );
  });
  return { result, logs, statements };
}

/**
 * @param {any[]} logs
 * @param {string} type
 * @param {string} reason
 * @param {string | null} reference
 */
function assertUnappliedWarning(logs, type, reason, reference) {
  assert.equal(logs.length, 1);
  const [log] = logs;
  assert.equal(log.level, "warn");
  assert.equal(log.operation, "stripe_webhook_unapplied");
  assert.equal(log.drop_reason, reason);
  assert.equal(log.stripe_event_type, type);
  assert.equal(log.account_id, reference ?? undefined);
  assert.equal(log.error_id, webhookContext.correlationId);
  assert.equal(log.request_id, webhookContext.requestId);
  assert.equal(log.surface, "api");
  assert.equal(log.route, webhookContext.route);
  assert.equal(log.method, "POST");
  assert.equal(log.status_code, 200);
  assert.equal(typeof log.duration_ms, "number");
  assert.equal(
    log.message,
    "Stripe webhook event was acknowledged without changing billing state."
  );
  assert.doesNotMatch(
    JSON.stringify(log),
    /evt_private_payload|cs_private_payload|cus_private_payload|sub_private_payload|price_private_payload|in_private_payload|sub_array|cus_array|price_test_paid_monthly|private_free_text/
  );
}

const handledWebhookTypes = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed"
];

function referencedWebhookObject(/** @type {string} */ type) {
  return type === "checkout.session.completed"
    ? {
        id: "cs_private_payload",
        client_reference_id: accountId,
        customer: "cus_private_payload",
        subscription: "sub_private_payload",
        description: "private_free_text"
      }
    : type === "invoice.payment_failed"
      ? {
          id: "in_private_payload",
          subscription: "sub_private_payload",
          customer: "cus_private_payload",
          description: "private_free_text"
        }
      : {
          id: "sub_private_payload",
          customer: "cus_private_payload",
          status: "active",
          metadata: { account_id: accountId },
          items: { data: [{ price: { id: "price_private_payload" } }] },
          description: "private_free_text"
        };
}

for (const [type, status, billingStatus, delivered] of [
  ["invoice.payment_failed", "", "past_due", "2026-07-08"],
  ["invoice.payment_failed", "", "past_due", "2026-07-14"],
  ["customer.subscription.deleted", "canceled", "canceled", "2026-07-14"],
  [
    "customer.subscription.updated",
    "incomplete_expired",
    "canceled",
    "2026-07-08"
  ],
  ["customer.subscription.updated", "past_due", "past_due", "2026-07-08"],
  ["customer.subscription.updated", "unpaid", "past_due", "2026-07-14"],
  ["customer.subscription.created", "incomplete", "past_due", "2026-07-08"],
  ["customer.subscription.updated", "unknown", "grace", "2026-07-14"],
  ["customer.subscription.updated", "active", "active", "2026-07-14"]
]) {
  test(`July 5 webhook keeps its original deadline for ${status || type} delivered ${delivered}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse(delivered) });
    const object = referencedWebhookObject(type);
    const { result, statements } = await webhookOutcome({
      type,
      object: status ? { ...object, status } : object,
      updated: true
    });
    assert.deepEqual(result, { ok: true, data: { processed: true } });
    const update = statements.find((statement) =>
      /update public\.agent_outbox_accounts/.test(statement.sql)
    );
    assert.deepEqual(update.values.slice(4, 6), [
      billingStatus,
      billingStatus === "active" ? null : "2026-07-12T00:00:00.000Z"
    ]);
  });
}

for (const type of handledWebhookTypes) {
  for (const reason of [
    "invalid_object",
    "missing_reference",
    "no_matching_account"
  ]) {
    test(`webhook warns for ${type}: ${reason}`, async () => {
      const object =
        reason === "invalid_object"
          ? null
          : reason === "missing_reference"
            ? {}
            : referencedWebhookObject(type);
      const { result, logs, statements } = await webhookOutcome({
        type,
        object
      });
      assert.deepEqual(result, { ok: true, data: { processed: true } });
      const reference =
        reason === "no_matching_account" && type !== "invoice.payment_failed"
          ? accountId
          : null;
      assertUnappliedWarning(logs, type, reason, reference);
      const accountUpdates = statements.filter((statement) =>
        /update public\.agent_outbox_accounts/.test(statement.sql)
      );
      assert.equal(accountUpdates.length, 0);
      assert.equal(
        statements.some((statement) =>
          /update public\.agent_outbox_stripe_webhook_events/.test(
            statement.sql
          )
        ),
        false
      );
    });
  }
  for (const state of ["applied", "stale", "duplicate"]) {
    test(`webhook emits no log for ${type}: ${state}`, async () => {
      const { result, logs, statements } = await webhookOutcome({
        type,
        object: referencedWebhookObject(type),
        updated: state === "applied",
        matched: state === "stale",
        duplicate: state === "duplicate"
      });
      assert.deepEqual(result, {
        ok: true,
        data: { processed: state !== "duplicate" }
      });
      assert.deepEqual(logs, []);
      const associations = statements.filter((statement) =>
        /update public\.agent_outbox_stripe_webhook_events/.test(statement.sql)
      );
      assert.equal(associations.length, state === "applied" ? 1 : 0);
      assert.equal(
        statements.length,
        state === "duplicate" ? 1 : state === "applied" ? 5 : 4
      );
    });
  }
}

test("webhook emits no log for an unhandled event type", async () => {
  const { result, logs, statements } = await webhookOutcome({
    type: "private_free_text"
  });
  assert.deepEqual(result, { ok: true, data: { processed: true } });
  assert.deepEqual(logs, []);
  assert.equal(statements.length, 1);
});

test("webhook emits no unapplied warning when commit fails", async () => {
  const { result, logs } = await webhookOutcome({
    type: "checkout.session.completed",
    object: {},
    failCommit: true
  });
  assert.equal(result?.ok, false);
  if (result?.ok === false) assert.equal(result.error.status, 503);
  assert.equal(
    logs.some((log) => log.operation === "stripe_webhook_unapplied"),
    false
  );
  assert.equal(logs.length, 1);
  assert.equal(logs[0].operation, "stripe_webhook_processing");
});

test("webhook warns for a missing signature with the unchanged 400 response", async () => {
  const logs = await captureBillingLogs(async () => {
    const result = await handleStripeWebhookRequest(
      new Request("https://app.example.test/api/billing/webhook", {
        method: "POST",
        body: "{}"
      }),
      webhookContext,
      {
        connectionString: "postgresql://billing-test",
        config,
        stripe: /** @type {any} */ ({
          webhooks: {
            constructEvent() {
              assert.fail("unsigned request must not be verified");
            }
          }
        }),
        async runTransaction() {
          assert.fail("unsigned request must not reach the database");
        }
      }
    );
    assert.deepEqual(result, {
      ok: false,
      error: {
        status: 400,
        code: "invalid_request",
        message: "Stripe signature is required."
      }
    });
  });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].level, "warn");
  assert.equal(logs[0].operation, "stripe_webhook_signature");
  assert.equal(logs[0].status_code, 400);
  assert.equal(logs[0].error_id, webhookContext.correlationId);
  assert.equal(logs[0].request_id, webhookContext.requestId);
  assert.equal(logs[0].message, "Stripe webhook signature header is missing.");
});
