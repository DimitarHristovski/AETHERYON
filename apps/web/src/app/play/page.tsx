import type { Metadata } from "next";
import { GameSetup } from "@/game/GameSetup";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="First playable" title="Found a Settlement">
        Choose your kingdom and the land, then build and grow: gather timber, stone and ore, farm through the seasons,
        wall in your town, raise an army, hold off the AI kingdoms and conquer their Town Halls.
      </PageTitle>
      <GameSetup />
    </>
  );
}
