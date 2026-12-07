/**
 * Gas stations: a building players put beside a road. Every truck whose road
 * passes one drives faster, whoever owns the station, and the boosts stack:
 * each station on the way adds GAS_BOOST to the truck's speed.
 *
 * The count is taken once, when the truck sets off, along the road it will
 * drive (stations built or demolished later don't change a trip on the road).
 */

/** Money to build one. */
export const GAS_STATION_COST = 2_500;
/** Speed each station on the way adds: +5%. */
export const GAS_BOOST = 0.05;
/** A truck "passes" a station when its road comes this close to it (about one building cell). */
export const GAS_REACH_M = 100;
/** A station has to stand this close to a drivable road (its cell centre; cells are ~130 m across). */
export const GAS_ROAD_M = 75;

/** Speed multiplier from `stations` gas stations on the way: 1 + 5% each. */
export const gasSpeed = (stations: number) => 1 + GAS_BOOST * Math.max(0, stations);
/** Percent the stations add, for labels: 3 stations -> 15. */
export const gasPercent = (stations: number) => Math.round(GAS_BOOST * 100 * Math.max(0, stations));
