import { requireActor } from "@/server/request";
import { TabLinks } from "./nav-link";
import { settingsItems } from "@/lib/navigation";

/** Tabs across every setup and administration page the user may open. */
export async function SettingsNav() {
  const actor = await requireActor();
  const items = settingsItems(actor.permissions);
  return items.length > 1 ? <TabLinks label="Settings sections" items={items} /> : null;
}
