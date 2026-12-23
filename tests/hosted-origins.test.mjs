import assert from "node:assert/strict";
import test from "node:test";

import robots from "../app/robots.ts";
import sitemap from "../app/sitemap.ts";
import {
  classifyHost,
  hrefOnOrigin,
  hostedHostRedirect,
  pathBelongsOnApp,
  pathBelongsOnWebsite
} from "../src/shared/hosted-origins.ts";
import { SYSTEM_CONTRACT } from "../src/shared/system-contract.ts";

test("hosted origins keep local development on one origin", () => {
  assert.equal(classifyHost("127.0.0.1:38000"), "local");
  assert.equal(classifyHost("localhost"), "local");
  assert.equal(classifyHost("[::1]:38000"), "local");
  assert.equal(
    hostedHostRedirect("http://127.0.0.1:38000/human", "127.0.0.1:38000"),
    null
  );
  assert.equal(hrefOnOrigin("app", "/sign-in", "localhost:38000"), "/sign-in");
  assert.equal(
    hrefOnOrigin("website", "/#pricing", "127.0.0.1:38000"),
    "/#pricing"
  );
});

test("hosted origins send marketing-root app paths to the app origin", () => {
  assert.equal(classifyHost("agent-outbox.dev"), "website");
  assert.equal(pathBelongsOnApp("/human"), true);
  assert.equal(pathBelongsOnApp("/api/input/send"), true);
  assert.equal(pathBelongsOnApp("/api/contact"), false);
  assert.equal(
    hostedHostRedirect(
      "https://agent-outbox.dev/human?item=1",
      "agent-outbox.dev"
    )?.href,
    "https://app.agent-outbox.dev/human?item=1"
  );
  assert.equal(
    hostedHostRedirect("https://agent-outbox.dev/sign-up", "agent-outbox.dev")
      ?.href,
    "https://app.agent-outbox.dev/sign-up"
  );
  assert.equal(
    hostedHostRedirect(
      "https://agent-outbox.dev/api/contact",
      "agent-outbox.dev"
    ),
    null
  );
  assert.equal(
    hostedHostRedirect(
      "https://agent-outbox.dev/api/client-events",
      "agent-outbox.dev"
    ),
    null
  );
  assert.equal(
    hostedHostRedirect(
      "https://app.agent-outbox.dev/api/client-events",
      "app.agent-outbox.dev"
    ),
    null
  );
  assert.equal(
    hostedHostRedirect(
      "https://agent-outbox.dev/api/client-eventsx",
      "agent-outbox.dev"
    )?.href,
    "https://app.agent-outbox.dev/api/client-eventsx"
  );
  assert.equal(
    hrefOnOrigin("app", "/sign-up", "agent-outbox.dev"),
    "https://app.agent-outbox.dev/sign-up"
  );
});

test("hosted origins keep the marketing page on the website root", () => {
  assert.equal(pathBelongsOnWebsite("/"), true);
  assert.equal(pathBelongsOnWebsite("/docs/api"), true);
  assert.equal(
    hostedHostRedirect("https://agent-outbox.dev/", "agent-outbox.dev"),
    null
  );
  assert.equal(
    hostedHostRedirect("https://app.agent-outbox.dev/", "app.agent-outbox.dev")
      ?.href,
    "https://app.agent-outbox.dev/human"
  );
  assert.equal(
    hostedHostRedirect(
      "https://app.agent-outbox.dev/docs/api",
      "app.agent-outbox.dev"
    )?.href,
    "https://agent-outbox.dev/docs/api"
  );
  assert.equal(
    hrefOnOrigin("website", "/#installation", "app.agent-outbox.dev"),
    `${SYSTEM_CONTRACT.hostedWebsiteBaseUrl}/#installation`
  );
});

test("crawler metadata exposes only public website pages", () => {
  const pages =
    "/ /docs/api /docs/api/concepts /docs/api/capabilities /docs/api/ui /docs/api/reliability /docs/api/reference /contact /privacy-policy /terms-of-service";
  const privatePaths =
    "/human /human/storyboard /caller/connect/approve /upgrade /sign-in /sign-up /sign-out /api/input/send";
  assert.deepEqual(
    sitemap().map(({ url }) => url),
    pages.split(" ").map((path) => `https://agent-outbox.dev${path}`)
  );

  const { rules, sitemap: sitemapUrl } = robots();
  assert.equal(sitemapUrl, "https://agent-outbox.dev/sitemap.xml");
  assert.ok(!Array.isArray(rules) && rules.userAgent === "*");
  // Without wildcards, a robots.txt rule matches every path it prefixes.
  const blocked = (/** @type {string} */ path) =>
    [rules.disallow ?? []].flat().some((rule) => path.startsWith(rule));
  assert.deepEqual(pages.split(" ").filter(blocked), []);
  assert.deepEqual(
    privatePaths.split(" ").filter(blocked),
    privatePaths.split(" ")
  );
});
