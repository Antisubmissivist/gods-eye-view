/** Flat marks on the map: fires, found places, the visitor, and a route. */
import * as Cesium from 'cesium';

const SIZE = 64;
const { Cartesian3 } = Cesium;
const color = (css, alpha = 1) =>
  Cesium.Color.fromCssColorString(css).withAlpha(alpha);
const AMBER = color('#ffb347');
const FIRE = color('#ff6a3d');

function sprite(paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const pen = canvas.getContext('2d');
  pen.translate(SIZE / 2, SIZE / 2);
  paint(pen);
  return canvas;
}
const disc = (pen, radius, fill, line, width) => {
  pen.beginPath();
  pen.arc(0, 0, radius, 0, Math.PI * 2);
  pen.fillStyle = fill;
  pen.fill();
  if (!width) return;
  pen.lineWidth = width;
  pen.strokeStyle = line;
  pen.stroke();
};
const EMBER = sprite((pen) => {
  const glow = pen.createRadialGradient(0, 0, 2, 0, 0, 30);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.3, 'rgba(255, 255, 255, 0.75)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  pen.fillStyle = glow;
  pen.fillRect(-32, -32, 64, 64);
});
const ME = sprite((pen) => {
  disc(pen, 28, 'rgba(77, 163, 255, 0.25)');
  disc(pen, 14, '#4da3ff', '#fff', 5);
});
const numbered = (number) =>
  sprite((pen) => {
    disc(pen, 25, '#ffb347', '#05070a', 4);
    pen.fillStyle = '#05070a';
    pen.font = '700 30px Archivo, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(String(number), 0, 2);
  });

export function createMarkers({ scene, draw, rig }) {
  const collection = () =>
    scene.primitives.add(new Cesium.BillboardCollection());
  const fires = collection();
  const places = collection();
  const self = collection();
  let route = null;
  let routeTurn = 0;
  const fit = () => {
    const { clientWidth, clientHeight } = scene.canvas;
    return Cesium.Math.clamp(Math.min(clientWidth, clientHeight) / 800, 0.5, 1);
  };
  const above = {
    // Buildings must not hide what the visitor asked for.
    disableDepthTestDistance: 200_000,
    verticalOrigin: Cesium.VerticalOrigin.CENTER,
  };

  /*
   * Low above the ground, marks on the far side of the Earth are so distant
   * that the depth test lets some of them shine through it.
   */
  let wanted = true;
  const hideFar = () => {
    fires.show = wanted && scene.camera.positionCartographic.height > 120_000;
  };
  scene.camera.changed.addEventListener(hideFar);
  scene.camera.moveEnd.addEventListener(hideFar);

  return {
    setFires(cells) {
      fires.removeAll();
      const size = fit();
      for (const [lon, lat, count, megawatts] of cells) {
        const heat = Math.min(1, Math.log10(1 + megawatts) / 3.6);
        fires.add({
          position: Cartesian3.fromDegrees(lon, lat, 2000),
          image: EMBER,
          imageId: 'ember',
          scale: (0.05 + heat ** 2 * 0.26) * size,
          color: FIRE.withAlpha(0.25 + heat * 0.7),
          scaleByDistance: new Cesium.NearFarScalar(8e5, 2.6, 1.1e7, 1),
          id: { kind: 'fire', lat, lon, count, megawatts },
        });
      }
      draw();
    },
    showFires(on) {
      wanted = on;
      hideFar();
      draw();
    },
    /** Numbered pins, in the order of the list beside the map. */
    setPlaces(items) {
      places.removeAll();
      const ground = rig.ground();
      items.forEach((item, index) =>
        places.add({
          ...above,
          position: Cartesian3.fromDegrees(item.lon, item.lat, ground + 25),
          image: numbered(index + 1),
          imageId: `place-${index + 1}`,
          scale: 0.52,
          id: { kind: 'place', index },
        }),
      );
      draw();
    },
    /** Put the pins on the ground once its height is known. */
    settle() {
      const ground = rig.ground();
      for (const marks of [places, self])
        for (let i = 0; i < marks.length; i++) {
          const mark = marks.get(i);
          const at = Cesium.Cartographic.fromCartesian(mark.position);
          mark.position = Cartesian3.fromRadians(
            at.longitude,
            at.latitude,
            ground + (marks === self ? 3 : 25),
          );
        }
      draw();
    },
    setMe(point) {
      self.removeAll();
      if (point)
        self.add({
          ...above,
          position: Cartesian3.fromDegrees(point.lon, point.lat, 30),
          image: ME,
          imageId: 'me',
          scale: 0.55,
          id: { kind: 'me' },
        });
      draw();
    },
    /** A line that lies on the streets, whatever the shape of the ground. */
    async setRoute(line) {
      const turn = ++routeTurn;
      if (route) scene.groundPrimitives.remove(route);
      route = null;
      draw();
      if (!line?.length) return;
      await Cesium.GroundPolylinePrimitive.initializeTerrainHeights();
      if (turn !== routeTurn) return;
      route = scene.groundPrimitives.add(
        new Cesium.GroundPolylinePrimitive({
          geometryInstances: new Cesium.GeometryInstance({
            geometry: new Cesium.GroundPolylineGeometry({
              positions: line.map(([lon, lat]) =>
                Cartesian3.fromDegrees(lon, lat),
              ),
              width: 9,
            }),
          }),
          appearance: new Cesium.PolylineMaterialAppearance({
            material: Cesium.Material.fromType('PolylineOutline', {
              color: AMBER,
              outlineColor: color('#05070a', 0.85),
              outlineWidth: 2.5,
            }),
          }),
          classificationType: Cesium.ClassificationType.BOTH,
        }),
      );
      // It is prepared in the background; keep drawing until it is there.
      const wait = setInterval(() => {
        draw();
        if (!route || route.ready) clearInterval(wait);
      }, 120);
    },
    /** What the pointer is on, with a few pixels of forgiveness. */
    pick(position) {
      const hit = scene.pick(position, 14, 14);
      return hit?.id?.kind ? hit.id : null;
    },
    /** Screen position of a point, or null behind the Earth. */
    onScreen({ lat, lon, altitudeM = 0 }) {
      const point = Cartesian3.fromDegrees(lon, lat, altitudeM);
      const hidden = !new Cesium.EllipsoidalOccluder(
        Cesium.Ellipsoid.WGS84,
        scene.camera.positionWC,
      ).isPointVisible(point);
      return hidden
        ? null
        : (Cesium.SceneTransforms.worldToWindowCoordinates(scene, point) ??
            null);
    },
    /** Where on the globe the pointer is, or null in empty space. */
    under(position) {
      const hit = scene.camera.pickEllipsoid(position);
      if (!hit) return null;
      const at = Cesium.Cartographic.fromCartesian(hit);
      return {
        lat: Cesium.Math.toDegrees(at.latitude),
        lon: Cesium.Math.toDegrees(at.longitude),
      };
    },
  };
}
