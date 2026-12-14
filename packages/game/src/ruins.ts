import { cellToParent } from 'h3-js';
import { cellOf, PUBLIC_CELL_RES, type Coords } from './geo';

/**
 * Ruins of 2021: places where players of the original Package built businesses.
 * Each ruin covers one resolution-9 cell (~350 m across, the same coarseness as
 * other players' positions) and stands only where two or more old players
 * built, so it never points at one person. The first business built inside the
 * cell rebuilds it and pays out the salvage once.
 */
export const RUIN_RES = PUBLIC_CELL_RES;

/** The ruin cell a point falls in. */
export const ruinCellOf = (c: Coords) => cellToParent(cellOf(c), RUIN_RES);

/**
 * One-time money for rebuilding a ruin: more where more businesses stood,
 * capped. $550 to $2,000, so a ruin is a nice bonus on a $1,000 business
 * rather than a jackpot worth hunting ruins for.
 */
export const ruinSalvage = (oldBusinesses: number) => 500 + 50 * Math.min(Math.max(0, Math.floor(oldBusinesses)), 30);
