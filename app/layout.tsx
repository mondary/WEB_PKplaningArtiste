import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Planning Artiste MVP",
  description: "Prototype de planification de spectacles de comiques par départements",
  icons: {
    icon: "/icon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
