import { requireActor } from "@/server/request";
import { SectionTabs } from "./nav-link";
import { peopleItems, settingsItems } from "@/lib/navigation";

/** Tabs across the pages of one section: Users and roles, or the setup pages under Settings. */
export async function SettingsNav() {
  const actor = await requireActor();
  return (
    <SectionTabs
      sections={[
        { label: "Users and roles sections", items: peopleItems(actor.permissions) },
        { label: "Settings sections", items: settingsItems(actor.permissions) },
      ]}
    />
  );
}
