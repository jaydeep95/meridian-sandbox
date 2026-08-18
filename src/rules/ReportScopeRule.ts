/**
 * Report parameters may NARROW scope but never widen it (M6-13).
 *
 * Scoping is applied after parameter validation, so a crafted request naming another
 * team returns the caller's permitted scope rather than that team's data.
 */
export function narrowToPermitted(requestedTeams: string[], permittedTeams: string[]): string[] {
  if (requestedTeams.length === 0) return permittedTeams;
  const permitted = new Set(permittedTeams);
  return requestedTeams.filter((team) => permitted.has(team));
}
