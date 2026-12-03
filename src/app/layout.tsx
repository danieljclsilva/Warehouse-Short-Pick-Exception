import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { PwaServiceWorker } from "@/components/pwa-service-worker";
import { THEME_INIT_SCRIPT } from "@/components/theme";
import { ThemeProvider } from "@/components/theme-picker";
import "./globals.css";
import "./christmas.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Short Pick · Warehouse exceptions",
  description: "Report and manage warehouse short-pick exceptions.",
  applicationName: "Short Pick",
  appleWebApp: { capable: true, title: "Short Pick", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#24765d" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1513" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col"><PwaServiceWorker /><ThemeProvider>{children}</ThemeProvider></body>
    </html>
  );
}
