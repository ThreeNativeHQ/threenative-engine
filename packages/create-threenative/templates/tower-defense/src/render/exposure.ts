import {
  type IExposureSettings,
  exposureSettings as coreExposureSettings,
} from "@threenative/core";
export type { IExposureSettings } from "@threenative/core";

export const exposureSettings: Readonly<IExposureSettings> = {
  ...coreExposureSettings,
  // The dark surround occupies most of the view when zoomed out. Limit adaptation so it does
  // not wash out the bright board or hide the colour that identifies each unit.
  maxStops: 0.3,
  minStops: -1,
};
