import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@/styles/globals.css";
import { SessionProvider } from "@/lib/auth/session-context";
import { AppShell } from "@/components/layout/app-shell";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/lib/theme/theme-context";
import { CustomizationProvider } from "@/lib/customization/preferences";
import { BrandProvider } from "@/lib/brand/brand-context";
import { FormErrors } from "@/components/ui/form-errors";

export const metadata: Metadata = {
  title: {
    default: "Forge — Business, in Motion",
    template: "%s | Forge",
  },
  description: "Dance academy management: students, batches, fees, attendance and classes",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Forge",
  },
};

export const viewport: Viewport = {
  themeColor: "#0A0D14",
};

const THEME_INIT_SCRIPT = `
(function(){try{
  var m=localStorage.getItem('forge-theme')||'dark';
  var r=m==='system'?(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):(m==='light'?'light':'dark');
  document.documentElement.classList.remove('light','dark');
  document.documentElement.classList.add(r);
  document.documentElement.style.colorScheme=r;
}catch(e){document.documentElement.classList.add('dark');}})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body>
        <Script id="forge-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <ThemeProvider>
          <SessionProvider>
            <DemoStoreProvider>
              <BrandProvider>
                <CustomizationProvider>
                  <FormErrors />
                  <AppShell>{children}</AppShell>
                </CustomizationProvider>
              </BrandProvider>
            </DemoStoreProvider>
          </SessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
