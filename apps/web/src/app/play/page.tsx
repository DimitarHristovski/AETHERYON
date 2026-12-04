import type { Metadata } from "next";
import { GameSetup } from "@/game/GameSetup";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="Phase 1 prototype" title="Found a Settlement">
        Choose your kingdom and the land, then explore your starting settlement. This build covers the map,
        camera and selection; construction, economy and warfare arrive in the next phases.
      </PageTitle>
      <GameSetup />
    </>
  );
}
