import { PageHeader } from "@/components/PageHeader";
import { Pricing } from "@/components/Pricing";

export default function PricingPage() {
  return (
    <main>
      <PageHeader title="Pricing" description="The monthly membership fee and its history." />
      <Pricing />
    </main>
  );
}
