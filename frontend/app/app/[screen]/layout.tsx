import { SCREENS } from "@fiscus/core";

export function generateStaticParams() {
  return SCREENS.map((screen) => ({ screen }));
}

export default function ScreenLayout({ children }: { children: React.ReactNode }) {
  return children;
}
