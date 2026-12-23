import type { MetadataRoute } from "next";

import { API_DOC_PAGES, apiDocHref } from "../src/shared/api-docs-manifest.ts";
import { SYSTEM_CONTRACT } from "../src/shared/system-contract.ts";

// Only pages served to signed-out visitors on the website origin belong here.
// /upgrade requires sign-in and redirects to the app origin.
const PUBLIC_PATHS = [
  "/",
  ...API_DOC_PAGES.map(({ slug }) => apiDocHref(slug)),
  "/contact",
  "/privacy-policy",
  "/terms-of-service"
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({
    url: new URL(path, SYSTEM_CONTRACT.hostedWebsiteBaseUrl).href
  }));
}
