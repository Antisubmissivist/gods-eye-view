/** Feed records as the actors expect them: `height` above the globe surface. */
export const asReports = (list) =>
  list.map((craft) => ({
    ...craft,
    height: craft.geomM ?? craft.altitudeM ?? 0,
  }));
