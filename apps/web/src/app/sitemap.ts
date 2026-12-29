import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/self-host", "/privacy", "/terms"].map((path) => ({
    url: path,
    changeFrequency: "weekly",
    priority: path === "/" ? 1 : 0.6,
  }));
}
