import type { MetadataRoute } from "next";

import { SYSTEM_CONTRACT } from "../src/shared/system-contract.ts";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/human/",
        "/caller/",
        "/sign-in",
        "/sign-up",
        "/sign-out"
      ]
    },
    sitemap: new URL("/sitemap.xml", SYSTEM_CONTRACT.hostedWebsiteBaseUrl).href
  };
}
