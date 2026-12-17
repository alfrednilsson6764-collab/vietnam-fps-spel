import { Group } from '../core/Physics';

/** The two sides: American forces and the North Vietnamese Army. */
export type Team = 'us' | 'nva';

export const enemyOf = (t: Team): Team => (t === 'us' ? 'nva' : 'us');

/** Collision group of a team's soldier hit boxes (the player always uses Group.PLAYER). */
export const TEAM_GROUP: Record<Team, number> = { us: Group.US, nva: Group.ENEMY };

/** Every soldier group, for movement blocking. */
export const SOLDIER_GROUPS = Group.US | Group.ENEMY;

/**
 * Collision groups a soldier of `team` can hit: the other team's soldiers, plus the player when the
 * player is on the other side (no friendly fire).
 */
export function hostileMask(team: Team, playerTeam: Team): number {
  return TEAM_GROUP[enemyOf(team)] | (team !== playerTeam ? Group.PLAYER : 0);
}

export const TEAM_NAME: Record<Team, string> = { us: 'USA', nva: 'Nordvietnam' };
