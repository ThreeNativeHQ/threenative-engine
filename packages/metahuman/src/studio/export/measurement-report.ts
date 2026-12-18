interface IStudioMeasurement {
  group: string;
  label: string;
  unit: string;
  target?: number;
  fitted?: number;
  value?: number;
  min?: number;
  max?: number;
  readOnly?: boolean;
}

/**
 * Serializes fitted character measurements as a quoted CSV with the Humanoit column order.
 * @situation export target and fitted measurements for a tailor or spreadsheet
 * @requires npm i @threenative/metahuman
 * @example const csv = studioMeasurements([{ group: "Body", label: "Waist", unit: "cm", value: 78 }]);
 */
export function studioMeasurements(rows: readonly IStudioMeasurement[]): string {
  const table = [
    [
      "Group",
      "Measurement",
      "Unit",
      "Target",
      "Fitted",
      "With sculpt",
      "Minimum target",
      "Maximum target",
      "Read only",
    ],
    ...rows.map(({ group, label, unit, target, fitted, value, min, max, readOnly }) => [
      group,
      label,
      unit,
      target,
      fitted,
      value,
      min,
      max,
      readOnly,
    ]),
  ];
  return `${table
    .map((row) => row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(","))
    .join("\r\n")}\r\n`;
}
