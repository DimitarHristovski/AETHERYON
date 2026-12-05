import type { Metadata } from "next";
import { PlayScreen } from "@/game/PlayScreen";
import { PageTitle } from "@/components/PageTitle";

export const metadata: Metadata = { title: "Play" };

export default function PlayPage() {
  return (
    <>
      <PageTitle eyebrow="First playable" title="Found a Settlement">
        Choose your kingdom and the land, then build and grow: gather timber, stone and ore, farm through the seasons,
        wall in your town, raise an army, and conquer rival Town Halls — against AI kingdoms or other players.
      </PageTitle>
      <PlayScreen />
    </>
  );
}
