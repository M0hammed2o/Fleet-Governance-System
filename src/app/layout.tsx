import type { Metadata } from "next";
import { Archivo, IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";
import "@/components/fleet-ui/fleet-ui.css";
import { Suspense } from "react";
import { AppNavigation } from "@/components/app-navigation";
import { ToastProvider } from "@/components/ui/toast";

const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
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
