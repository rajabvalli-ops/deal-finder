/**
 * Whether a device that follows `followed` top-level categories should hear about a deal
 * whose category lineage (the category and its ancestors) is `lineage`. Following nothing
 * means every category; a deal without a category only reaches devices following everything.
 */
export function followsDealCategory(followed: readonly string[], lineage: readonly string[]) {
  return followed.length === 0 || lineage.some((id) => followed.includes(id));
}
