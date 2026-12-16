import type { NextConfig } from "next";

const pagesPath = process.env.NEXT_PUBLIC_PAGES_PATH;
const config: NextConfig = {
  output: pagesPath ? "export" : "standalone",
  basePath: pagesPath || "",
  devIndicators: false,
  poweredByHeader: false,
  rewrites: pagesPath
    ? undefined
    : async function rewrites() {
        return [
          {
            source: "/api/:path*",
            destination:
              (process.env.API_ORIGIN || "http://127.0.0.1:8000") +
              "/api/:path*",
          },
        ];
      },
};
export default config;
