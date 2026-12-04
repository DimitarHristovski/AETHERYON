import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="font-display text-xs tracking-[0.4em] text-bronze">UNCHARTED</p>
      <h1 className="title-gilded mt-3 text-5xl font-bold">Here Be Nothing</h1>
      <p className="mx-auto mt-4 max-w-md text-parchment-dim">
        No cartographer has recorded this place. Perhaps it does not exist. Perhaps it is not meant to be found.
      </p>
      <Link href="/world" className="frame frame-link mt-8 inline-block px-6 py-3 font-display text-sm tracking-widest text-gold-bright">
        RETURN TO THE ATLAS
      </Link>
    </div>
  );
}
