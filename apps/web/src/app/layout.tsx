import type { Metadata } from "next";
import Link from "next/link";
import { Cinzel, EB_Garamond } from "next/font/google";
import "./globals.css";

const cinzel = Cinzel({ variable: "--font-cinzel", subsets: ["latin"], weight: ["500", "700"] });
const garamond = EB_Garamond({ variable: "--font-garamond", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Aetheryon", template: "%s · Aetheryon" },
  description:
    "An ancient world of twelve civilizations and one hundred and forty-four kingdoms.",
};

const nav = [
  { href: "/campaign", label: "Campaign" },
  { href: "/play", label: "Skirmish" },
  { href: "/world", label: "Atlas" },
  { href: "/codex", label: "Codex" },
] as const;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${cinzel.variable} ${garamond.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col text-lg">
        <header className="border-b border-bronze/40 bg-stone-950/80 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-4 py-3 sm:px-6">
            <Link href="/" className="title-gilded text-xl font-bold sm:text-2xl">
              AETHERYON
            </Link>
            <nav aria-label="Main" className="flex gap-1 font-display text-sm tracking-widest">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded px-3 py-2 text-parchment-dim transition-colors hover:text-gold-bright focus-visible:text-gold-bright focus-visible:outline focus-visible:outline-gold"
                >
                  {item.label.toUpperCase()}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">{children}</main>
        <footer className="border-t border-bronze/30 py-6 text-center text-sm text-parchment-dim/70">
          <p className="font-display tracking-widest">THE WORLD EXISTED BEFORE YOU · IT WILL REMAIN AFTER</p>
        </footer>
      </body>
    </html>
  );
}
