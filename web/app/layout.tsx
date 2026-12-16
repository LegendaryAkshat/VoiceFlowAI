import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "./styles.css";

// Start downloading and compiling SQLite in parallel with the Next.js chunks.
// The inline script only ships in the static export and never reads user data.
const pages = process.env.NEXT_PUBLIC_PAGES_PATH;
const warmup = `
if (typeof Worker !== "undefined" && new URLSearchParams(location.search).get("engine") !== "python") {
  const desk = new Worker(${JSON.stringify(pages + "/runtime/quick.js")}, {name:"VoiceFlow SQLite"});
  window.voiceFlowWorker = desk;
  desk.onerror = () => { desk.terminate(); delete window.voiceFlowWorker; };
}`;

export const metadata: Metadata = {
  title: "VoiceFlow AI · Support studio",
  description:
    "Talk to Nova, track an order, schedule service or work the human support queue.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      {pages && (
        <head>
          <script dangerouslySetInnerHTML={{ __html: warmup }} />
        </head>
      )}
      <body>{children}</body>
    </html>
  );
}
