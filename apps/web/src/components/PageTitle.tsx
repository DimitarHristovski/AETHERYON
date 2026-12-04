import Link from "next/link";
import type { ReactNode } from "react";

export function PageTitle({
  eyebrow,
  title,
  children,
  crumbs = [],
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
  crumbs?: { href: string; label: string }[];
}) {
  return (
    <header className="mb-10">
      {crumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-4 text-sm text-parchment-dim">
          <ol className="flex flex-wrap gap-2">
            {crumbs.map((c) => (
              <li key={c.href} className="after:ml-2 after:text-bronze after:content-['›']">
                <Link href={c.href} className="hover:text-gold-bright">
                  {c.label}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {eyebrow && (
        <p className="font-display text-xs tracking-[0.3em] text-bronze uppercase">{eyebrow}</p>
      )}
      <h1 className="title-gilded mt-1 text-4xl font-bold sm:text-5xl">{title}</h1>
      {children && <div className="mt-4 max-w-3xl text-parchment-dim">{children}</div>}
    </header>
  );
}

export function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="rune-divider mb-6 font-display text-sm tracking-[0.3em] uppercase">
      <span>{children}</span>
    </h2>
  );
}
