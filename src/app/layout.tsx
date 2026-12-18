import type { Metadata, Viewport } from "next";
import "./globals.css";
import { KeepFormOnError } from "@/components/keep-form-on-error";

export const metadata: Metadata = { title: { default: "Asset Portal", template: "%s · Asset Portal" }, description: "Asset management and lifecycle portal" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <KeepFormOnError />
        {children}
      </body>
    </html>
  );
}
