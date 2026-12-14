"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Simulation is no longer a separate page. A mission chooses simulated actors in
// the wizard and the main view splits to show the devices. This route only
// remains so an old bookmark or link lands somewhere sensible.
export default function SimulatePage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/");
  }, [router]);
  return null;
}
