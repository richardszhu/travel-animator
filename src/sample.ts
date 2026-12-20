import worldTour from '../examples/world-tour.json';
import { validateTrip } from './trip';
import type { TripInput } from './types';

/** The bundled example, run through the parser so it is normalised like any pasted route. */
export const SAMPLE_TRIP: TripInput = validateTrip(worldTour).trip!;
