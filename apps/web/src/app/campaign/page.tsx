import type { Metadata } from "next";
import { CampaignView } from "@/campaign/CampaignView";

export const metadata: Metadata = { title: "The Anomaly's Empire" };

export default function CampaignPage() {
  return <CampaignView />;
}
