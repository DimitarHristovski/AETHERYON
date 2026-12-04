import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { catalog } from "@aetheryon/asset-engine";
import { kingdoms } from "@aetheryon/lore";
import { AssetWorkbench } from "@/components/AssetWorkbench";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Asset workbench", robots: { index: false } };

export default function AssetWorkbenchPage() {
  // No authentication exists yet, so administration tools are only served in development.
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <>
      <PageTitle eyebrow="Development tools" title="Asset Workbench">
        Compose generation prompts from each subrace&apos;s visual identity. {catalog.length} foundational
        slots × {kingdoms.length} subraces = {(catalog.length * kingdoms.length).toLocaleString("en")} designs.
        No images have been generated yet: generation, upload and review need the asset API, which is
        not built yet.
      </PageTitle>
      <AssetWorkbench />
    </>
  );
}
