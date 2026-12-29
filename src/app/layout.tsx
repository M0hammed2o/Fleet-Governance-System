import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "@/components/fleet-ui/fleet-ui.css";
import { Suspense } from "react";
import { AppNavigation } from "@/components/app-navigation";
import { ToastProvider } from "@/components/ui/toast";

// Bundled (SIL Open Font License, see ./fonts) so a build never depends on reaching Google Fonts.
const archivo = localFont({ src: "./fonts/archivo-latin-wght-normal.woff2", variable: "--font-archivo", weight: "400 700" });
const inter = localFont({ src: "./fonts/inter-latin-wght-normal.woff2", variable: "--font-inter", weight: "400 700" });
const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400" },
    { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500" },
    { path: "./fonts/ibm-plex-mono-latin-600-normal.woff2", weight: "600" },
  ],
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  title: "Fleet Governance by GenBridge",
  description: "Tenant-isolated fleet governance, evidence and operational oversight.",
  applicationName: "Fleet Governance by GenBridge",
  openGraph: { title: "Fleet Governance by GenBridge", description: "Tenant-isolated fleet governance, evidence and operational oversight.", siteName: "Fleet Governance by GenBridge" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${archivo.variable} ${plexMono.variable} ${inter.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-canvas text-ink">
        <ToastProvider>
          <div className="flex min-h-full flex-col">
            <Suspense fallback={null}><AppNavigation /></Suspense>
            <div className="flex min-w-0 flex-1 flex-col">{children}</div>
          </div>
        </ToastProvider>
      </body>
    </html>
  );
}
