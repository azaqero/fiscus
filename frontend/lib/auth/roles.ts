// Thin helpers over the shared @fiscus/core role contract. No role/matrix is
// redefined here.

import {
  canSee,
  landingScreen,
  permissionFor,
  sectionsFor,
  type Permission,
  type Role,
  type ScreenKey,
} from "@fiscus/core";

export {
  canSee,
  permissionFor,
  sectionsFor,
  type Permission,
  type Role,
  type ScreenKey,
};

export function screenPath(screen: ScreenKey): string {
  return `/app/${screen}`;
}

/** Single role → its dashboard; multiple roles → consolidated home. */
export function landingPath(roles: Role[]): string {
  const screen = landingScreen(roles);
  return screen ? screenPath(screen) : "/app";
}
