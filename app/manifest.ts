import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BookBridge",
    short_name: "BookBridge",
    display: "standalone",
    start_url: "/",
    theme_color: "#10594e",
    background_color: "#f9faf7",
    icons: [{ src: "/bridge.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
