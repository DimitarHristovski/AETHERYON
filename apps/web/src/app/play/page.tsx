import type { Metadata } from "next";
import { GameSetup } from "@/game/GameSetup";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="Phase 4 prototype" title="Found a Settlement">
        Choose your kingdom and the land, then build and grow: gather timber, stone and ore, farm through the seasons,
        train an army and hold off the raiders. Conquest of rival towns arrives in the next phase.
      </PageTitle>
      <GameSetup />
    </>
  );
}
