import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "./styles.css";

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
      <body>{children}</body>
    </html>
  );
}
