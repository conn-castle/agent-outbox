import type { MetadataRoute } from "next";

import { APP_PREFIXES } from "../src/shared/hosted-origins.ts";
import { SYSTEM_CONTRACT } from "../src/shared/system-contract.ts";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: APP_PREFIXES
    },
    sitemap: new URL("/sitemap.xml", SYSTEM_CONTRACT.hostedWebsiteBaseUrl).href
  };
}
