import type { MetadataRoute } from "next";
import { alternates } from "@/lib/seo";

const routes = [
  { path: "/", priority: 1 },
  { path: "/about", priority: 0.7 },
  { path: "/gallery", priority: 0.7 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return routes.flatMap((route) => (["ka", "en"] as const).map((locale) => ({
    url: alternates(route.path)[locale],
    alternates: { languages: alternates(route.path) },
    lastModified: new Date(),
    changeFrequency: "weekly",
    priority: route.priority,
  })));
}
