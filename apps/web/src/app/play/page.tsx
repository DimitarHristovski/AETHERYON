import type { Metadata } from "next";
import { GameSetup } from "@/game/GameSetup";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="Phase 2 prototype" title="Found a Settlement">
        Choose your kingdom and the land, then build: place buildings, send workers, queue projects, upgrade,
        repair and demolish. Gathering, farming and warfare arrive in the next phases.
      </PageTitle>
      <GameSetup />
    </>
  );
}
