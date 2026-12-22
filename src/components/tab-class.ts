import { cx } from "./ui";

export const tabClass = (active: boolean) =>
  cx("whitespace-nowrap border-b-2 px-3 pb-2.5 pt-2 text-sm transition-colors", active ? "border-brand-600 font-semibold text-ink" : "border-transparent text-muted hover:border-slate-300 hover:text-ink");
