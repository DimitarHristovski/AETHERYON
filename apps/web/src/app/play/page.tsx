import type { Metadata } from "next";
import { GameSetup } from "@/game/GameSetup";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="Phase 3 prototype" title="Found a Settlement">
        Choose your kingdom and the land, then build and grow: gather timber, stone and ore, farm through the seasons,
        train workers and keep your people fed. Warfare arrives in the next phases.
      </PageTitle>
      <GameSetup />
    </>
  );
}
