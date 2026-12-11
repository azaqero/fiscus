// CIP-57 blueprint helpers shared by the browser-safe modules.
//
// The bundled blueprint ships only the project-owned validators (today, the
// disbursement receipt). Library validators (treasury, vesting, settings) come
// precompiled from @contracts-library/meshjs and never appear here.

export interface BlueprintValidator {
  title: string;
  compiledCode: string;
  hash?: string;
  redeemer?: { title?: string; schema?: unknown };
  parameters?: {
    title: string;
    schema: { $ref?: string };
  }[];
  [key: string]: unknown;
}

export interface Blueprint {
  [key: string]: unknown;
  preamble: {
    title: string;
    description: string;
    version: string;
    plutusVersion: string;
    compiler?: { name: string; version: string };
    license?: string;
  };
  validators: BlueprintValidator[];
  definitions?: Record<string, unknown>;
}

/**
 * Find one validator by its "<module>.<validator>.<purpose>" title. Accepts the
 * full title or a "<validator>.<purpose>" suffix, so callers do not depend on
 * the module name.
 */
export function findValidator(
  blueprint: Blueprint | null,
  titleOrSuffix: string,
): BlueprintValidator {
  if (!blueprint) {
    throw new Error(
      "No blueprint available: build the on-chain component first (`just build`).",
    );
  }
  const match = blueprint.validators.find(
    (v) => v.title === titleOrSuffix || v.title.endsWith(`.${titleOrSuffix}`),
  );
  if (!match) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${titleOrSuffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return match;
}
