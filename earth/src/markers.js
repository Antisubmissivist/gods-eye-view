/** Flat marks on the map: fires, found places, the visitor, and a route. */
import * as Cesium from 'cesium';

const SIZE = 128;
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
/** High-DPI crisp thermal spark instead of a blurry orange blotch. */
const EMBER = sprite((pen) => {
  const glow = pen.createRadialGradient(0, 0, 2, 0, 0, 56);
  glow.addColorStop(0, 'rgba(255, 248, 224, 1)');
  glow.addColorStop(0.16, 'rgba(255, 168, 92, 0.92)');
  glow.addColorStop(0.42, 'rgba(255, 92, 48, 0.32)');
  glow.addColorStop(1, 'rgba(255, 70, 30, 0)');
  pen.fillStyle = glow;
  pen.fillRect(-64, -64, 128, 128);
});
const ME = sprite((pen) => {
  disc(pen, 54, 'rgba(77, 163, 255, 0.22)');
  disc(pen, 26, '#4da3ff', '#fff', 9);
});
const numbered = (number) =>
  sprite((pen) => {
    disc(pen, 48, '#ffb347', '#05070a', 7);
    pen.fillStyle = '#05070a';
    pen.font = '700 56px Archivo, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(String(number), 0, 3);
  });

/** Price pill pin for hotels with live rates (e.g. "1 · ¥12,800"). */
const pricedPin = (number, badge) => {
  const label = `${number} · ${badge}`;
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  pen.font = '700 26px Archivo, sans-serif';
  const w = Math.max(120, Math.ceil(pen.measureText(label).width) + 34);
  const h = 52;
  canvas.width = w;
  canvas.height = h;
  pen.font = '700 26px Archivo, sans-serif';
  const r = h / 2;
  pen.beginPath();
  pen.moveTo(r, 3);
  pen.lineTo(w - r, 3);
  pen.arcTo(w - 3, 3, w - 3, r, r - 3);
  pen.arcTo(w - 3, h - 3, w - r, h - 3, r - 3);
  pen.lineTo(r, h - 3);
  pen.arcTo(3, h - 3, 3, r, r - 3);
  pen.arcTo(3, 3, r, 3, r - 3);
  pen.closePath();
  pen.fillStyle = '#ffb347';
  pen.fill();
  pen.lineWidth = 4;
  pen.strokeStyle = '#05070a';
  pen.stroke();
  pen.fillStyle = '#05070a';
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(label, w / 2, h / 2 + 1);
  return canvas;
};

export function createMarkers({ scene, draw, rig }) {
  const collection = () =>
    scene.primitives.add(new Cesium.BillboardCollection());
  const fires = collection();
  const places = collection();
  const self = collection();
  const arcs = scene.primitives.add(new Cesium.PolylineCollection());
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
          scale: (0.045 + heat ** 2 * 0.13) * size,
          color: FIRE.withAlpha(0.38 + heat * 0.6),
          scaleByDistance: new Cesium.NearFarScalar(8e5, 1.9, 1.1e7, 0.78),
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
    /** Numbered pins (or price pills for hotels), in the order of the list. */
    setPlaces(items) {
      places.removeAll();
      const ground = rig.ground();
      items.forEach((item, index) => {
        const hasBadge = Boolean(item.badge);
        places.add({
          ...above,
          position: Cartesian3.fromDegrees(item.lon, item.lat, ground + 25),
          image: hasBadge
            ? pricedPin(index + 1, item.badge)
            : numbered(index + 1),
          imageId: hasBadge
            ? `place-${index + 1}-${item.badge}`
            : `place-${index + 1}`,
          scale: hasBadge ? 0.54 : 0.26,
          id: { kind: 'place', index },
        });
      });
      draw();
    },
    /** Elevated 3D great-circle flight arc (`[lon, lat, altM][]`). */
    setArc(points) {
      arcs.removeAll();
      if (points?.length >= 2) {
        arcs.add({
          positions: points.map(([lon, lat, alt = 0]) =>
            Cartesian3.fromDegrees(lon, lat, alt),
          ),
          width: 4.5,
          material: Cesium.Material.fromType('PolylineGlow', {
            glowPower: 0.25,
            color: AMBER,
          }),
        });
      }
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
          scale: 0.28,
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
